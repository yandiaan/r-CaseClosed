using System.Collections;
using System.Collections.Generic;
using CaseClosed.Api;
using TMPro;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;
using static CaseClosed.Investigation.StudioGraphics;

namespace CaseClosed.Investigation
{
    public sealed partial class CrimeSceneScreen
    {
        private static readonly Color ChatBackground = new Color32(40, 53, 51, 255);
        private readonly List<(TMP_Text Text, CanvasGroup Group)> speech = new();
        private static Sprite bubbleSprite;
        private PublicStatement challenge;
        private PublicEvidence exhibit;
        private string feedback;
        private int credibility, maxCredibility;
        private bool submitting;

        private static Sprite BubbleSprite()
        {
            if (bubbleSprite != null) return bubbleSprite;
            const int size = 24, radius = 10;
            var texture = new Texture2D(size, size, TextureFormat.RGBA32, false) { name = "Chat bubble" };
            var pixels = new Color32[size * size];
            for (var y = 0; y < size; y++)
            for (var x = 0; x < size; x++)
            {
                float dx = Mathf.Max(0, Mathf.Abs(x + .5f - size / 2f) - (size / 2f - radius));
                float dy = Mathf.Max(0, Mathf.Abs(y + .5f - size / 2f) - (size / 2f - radius));
                byte alpha = (byte)(255 * Mathf.Clamp01(radius + .5f - Mathf.Sqrt(dx * dx + dy * dy)));
                pixels[y * size + x] = new Color32(255, 255, 255, alpha);
            }
            texture.SetPixels32(pixels);
            texture.Apply(false, true);
            bubbleSprite = Sprite.Create(texture, new Rect(0, 0, size, size), Vector2.one / 2, 100, 0,
                SpriteMeshType.FullRect, new Vector4(radius, radius, radius, radius));
            return bubbleSprite;
        }

        private static void Round(Image image)
        {
            image.sprite = BubbleSprite();
            image.type = Image.Type.Sliced;
        }

        private float ChatBubble(string text, float y, float width, bool detective = false, PublicStatement statement = null, bool showSpeaker = true)
        {
            const int avatarRail = 50;
            float bubbleWidth = Mathf.Min(510, width - avatarRail - 16);
            float x = detective ? width - bubbleWidth - avatarRail : avatarRail;
            var fill = detective ? Brass : Paper;
            Button button = null;
            RectTransform bubble;
            if (statement != null && !statement.Refuted && !closed && credibility > 0)
            {
                button = Control(text, transcriptPaper, fill, () => ChooseStatement(statement));
                bubble = (RectTransform)button.transform;
                button.interactable = !submitting;
                interviewOrder.Add(button);
            }
            else bubble = Box("Chat message", transcriptPaper, fill);

            Round(bubble.GetComponent<Image>());
            bool canChallenge = button != null;
            var label = Label(bubble, body, 16, Ink, text, TextAlignmentOptions.TopLeft);
            label.enableAutoSizing = false;
            label.fontSize = 16;
            float textHeight = Mathf.Ceil(label.GetPreferredValues(text, bubbleWidth - 26, 0).y);
            float height = Mathf.Max(44, textHeight + (canChallenge ? 40 : 22));
            Place(bubble, x, y, bubbleWidth, height);
            Place(label.rectTransform, 13, 10, bubbleWidth - 26, textHeight + 2);
            if (canChallenge)
                Place(Label(bubble, display, 13, Stamp, Interview("challenge")).rectTransform, 13, height - 26, bubbleWidth - 24, 21);

            if (showSpeaker && detective)
            {
                var avatar = Node("Detective portrait", transcriptPaper);
                Place(avatar, width - 46, y + 1, 40, 46);
                avatar.gameObject.AddComponent<SuspectAvatar>().SetDetective();
            }
            else if (showSpeaker)
                DrawAvatar(transcriptPaper, speaker, 7, y + 1, 37, 43);

            if (statement != null)
                speech.Add((label, bubble.gameObject.AddComponent<CanvasGroup>()));
            return height + 8;
        }

        private void ChooseStatement(PublicStatement statement)
        {
            if (pending || submitting) return;
            FinishTyping();
            audioCues.Play(StudioAudio.Cue.Dial);
            if (progress.Evidence.Count == 0)
                feedback = Interview("noEvidence");
            else
            {
                feedback = null;
                challenge = statement;
                exhibit = null;
            }
            DrawInterview();
            if (challenge == null) ScrollToLatest();
        }

        private float DrawExhibits(float y, float width)
        {
            y += ChatBubble(StatementText(challenge), y, width);
            foreach (var item in progress.Evidence)
            {
                var name = Localized(item.Name, "ui.scene.evidence." + item.Kind);
                var row = Control(name, transcriptPaper, exhibit == item ? Brass : Paper, () =>
                {
                    audioCues.Play(StudioAudio.Cue.Dial);
                    exhibit = item;
                    float scroll = transcriptScroll.verticalNormalizedPosition;
                    DrawInterview();
                    Canvas.ForceUpdateCanvases();
                    transcriptScroll.verticalNormalizedPosition = scroll;
                    if (keyboard) EventSystem.current.SetSelectedGameObject(askButton.gameObject);
                });
                row.interactable = !submitting;
                Round(row.image);
                Place((RectTransform)row.transform, 19, y, width - 38, 48);
                Place(Label(row.transform, body, 15, Ink, name).rectTransform, 12, 0, width - 62, 48);
                interviewOrder.Add(row);
                y += 54;
            }
            return y;
        }

        private async void SubmitChallenge()
        {
            if (submitting || exhibit == null || challenge == null || closed) return;
            var statement = challenge;
            var item = exhibit;
            submitting = true;
            pending = true;
            DrawInterview();
            bool reveal = false;
            try
            {
                var result = await bridge.Refute(new RefuteRequest { StatementId = statement.Id, EvidenceId = item.Id });
                if (this == null) return;
                audioCues.Play(result.Correct ? StudioAudio.Cue.Match : StudioAudio.Cue.Miss);
                credibility = result.Credibility;
                feedback = copy.T(result.Feedback);
                if (result.Correct)
                {
                    statement.Refuted = true;
                    if (result.NewStatement != null && result.NewStatement.SuspectId == statement.SuspectId)
                    {
                        var messages = new List<PublicStatement>(interviews[statement.SuspectId]);
                        if (!messages.Exists(s => s.Id == result.NewStatement.Id))
                        {
                            messages.Add(result.NewStatement);
                            interviews[statement.SuspectId] = messages.ToArray();
                            reveal = true;
                        }
                    }
                }
            }
            catch (ApiRequestException error) when (error.Code == "NO_CREDIBILITY")
            {
                if (this == null) return;
                credibility = 0;
                feedback = Interview("outOfCredibility");
            }
            catch (ApiRequestException error) when (error.Code is "CASE_EXPIRED" or "CASE_ALREADY_FINISHED")
            {
                if (this == null) return;
                closed = true;
                retry.gameObject.SetActive(true);
                foreach (var prop in props) prop.Button.interactable = false;
                UpdateDesk();
                feedback = Interview("reopen");
            }
            catch (System.Exception)
            {
                if (this != null) feedback = Interview("challengeError");
            }
            finally
            {
                if (this != null)
                {
                    submitting = false;
                    pending = false;
                    challenge = null;
                    exhibit = null;
                    if (booth.gameObject.activeSelf)
                    {
                        DrawInterview(reveal, bonusOnly: true);
                        ScrollToLatest();
                    }
                }
            }
        }

        private IEnumerator AnimateSpeech(int first)
        {
            for (int i = first; i < speech.Count; i++)
            {
                speech[i].Group.alpha = 0;
                speech[i].Text.maxVisibleCharacters = 0;
            }
            for (int i = first; i < speech.Count; i++)
            {
                var (text, group) = speech[i];
                var motion = (RectTransform)group.transform;
                audioCues.Play(StudioAudio.Cue.Speech);
                text.ForceMeshUpdate();
                float duration = Mathf.Clamp(text.textInfo.characterCount / 100f, .18f, .68f);
                for (float time = 0; time < duration; time += Time.unscaledDeltaTime)
                {
                    float t = time / duration;
                    group.alpha = Mathf.Clamp01(t * 3);
                    motion.localScale = Vector3.one * Mathf.Lerp(.94f, 1, Mathf.Sin(Mathf.Min(1, t * 2) * Mathf.PI / 2));
                    text.maxVisibleCharacters = Mathf.CeilToInt(t * text.textInfo.characterCount);
                    yield return null;
                }
                group.alpha = 1;
                motion.localScale = Vector3.one;
                text.maxVisibleCharacters = int.MaxValue;
            }
            typing = null;
            askButton.interactable = false;
            askText.text = Interview("recorded");
            ScrollToLatest();
        }

        private void ScrollToLatest()
        {
            Canvas.ForceUpdateCanvases();
            transcriptScroll.verticalNormalizedPosition = 0;
        }
    }
}
