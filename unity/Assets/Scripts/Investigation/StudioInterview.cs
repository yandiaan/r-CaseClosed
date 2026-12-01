using System;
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
        private readonly Dictionary<string, PublicStatement[]> interviews = new();
        private readonly List<Button> interviewOrder = new();
        private readonly List<TMP_Text> transcript = new();
        private PublicSuspect[] suspects = Array.Empty<PublicSuspect>();
        private PublicSuspect speaker;
        private RectTransform booth, interviewPage, transcriptView, transcriptPaper;
        private ScrollRect transcriptScroll;
        private Button enterBooth, leaveBooth, askButton;
        private TMP_Text enterText, askText;

        private Coroutine typing;
        private string interviewError;

        private string Interview(string name) => copy.T("ui.interview." + name);

        private void BuildInterview()
        {
            enterBooth = Control("Interviews", header, Brass, () =>
            {
                booth.gameObject.SetActive(true);
                DrawInterview();
                EventSystem.current.SetSelectedGameObject(leaveBooth.gameObject);
            });
            enterText = Label(enterBooth.transform, display, 17, Ink, "", TextAlignmentOptions.Center);
            enterBooth.gameObject.SetActive(false);
            booth = Box("Interview room", panel, Ink, true);
            booth.gameObject.SetActive(false);
        }

        private void LoadInterview(InitResponse init)
        {
            suspects = init.Case.Suspects;
            interviews.Clear();
            foreach (var person in suspects)
            {
                if (!Array.Exists(init.Session.AskedSuspectIds, id => id == person.Id)) continue;
                interviews[person.Id] = Array.FindAll(init.Session.Statements, s => s.SuspectId == person.Id);
            }
            speaker = suspects.Length == 0 ? null : suspects[0];
            interviewError = null;
            enterText.text = Interview("open");
            enterBooth.gameObject.SetActive(speaker != null);
        }

        private void LayoutInterview()
        {
            float x = layout.PanelWidth - 124;
            Place((RectTransform)enterBooth.transform, x, 6, 112, 44);
            Place(enterText.rectTransform, 3, 0, 106, 44);
            Place(booth, 0, 0, layout.PanelWidth, Screen.height);
            if (booth.gameObject.activeSelf && speaker != null) DrawInterview();
        }

        private void DrawInterview(bool reveal = false)
        {
            FinishTyping();
            if (interviewPage != null)
            {
                interviewPage.gameObject.SetActive(false);
                Destroy(interviewPage.gameObject);
            }
            interviewOrder.Clear();
            transcript.Clear();
            float w = layout.PanelWidth, h = Screen.height;
            bool landscape = w >= 610 || (w >= 490 && h < 460);
            interviewPage = Node("Interview desk", booth);
            Place(interviewPage, 0, 0, w, h);
            leaveBooth = InterviewControl(interviewPage, "back", new Rect(12, 6, 100, 44), Paper, () =>
            {
                FinishTyping();
                booth.gameObject.SetActive(false);
                EventSystem.current.SetSelectedGameObject(enterBooth.gameObject);
            });
            Place(Label(interviewPage, display, 26, Paper, Interview("open"), TextAlignmentOptions.Right).rectTransform,
                123, 3, w - 137, 49);

            float cell = (w - 24) / suspects.Length;
            for (int i = 0; i < suspects.Length; i++)
            {
                var person = suspects[i];
                var selected = person == speaker;
                var card = Control(person.Name, interviewPage, selected ? Brass : ConsoleGreen, () =>
                {
                    if (pending) return;
                    speaker = person;
                    interviewError = null;
                    DrawInterview();
                    EventSystem.current.SetSelectedGameObject(interviewOrder[1 + Array.IndexOf(suspects, person)].gameObject);
                });
                interviewOrder.Add(card);
                Place((RectTransform)card.transform, 12 + i * cell, 58, cell - 4, 83);
                DrawAvatar(card.transform, person, (cell - 48) / 2, 2, 44, 50);
                Place(Label(card.transform, display, 15, selected ? Ink : Paper, person.Name,
                    TextAlignmentOptions.Center).rectTransform, 3, 52, cell - 10, 29);
            }

            float rail = landscape ? Mathf.Min(270, w * .37f) : w;
            float portraitHeight = landscape ? h - 228 : Mathf.Clamp(h * .29f, 108, 220);
            var wall = Box("Sound booth wall", interviewPage, ConsoleGreen);
            Place(wall, 12, 149, rail - 24, portraitHeight);
            for (int i = 0; i < 8; i++)
                Place(Box("Acoustic seam", wall, Ink), (rail - 24) * i / 8, 0, 1, portraitHeight);
            float avatarSize = Mathf.Min(rail - 38, portraitHeight - 20);
            DrawAvatar(wall, speaker, (rail - 24 - avatarSize) / 2, 0, avatarSize, portraitHeight);

            float tx = landscape ? rail : 12;
            float ty = landscape ? 149 : 155 + portraitHeight;
            float tw = w - tx - 12;
            float th = Mathf.Max(68, h - ty - 64);
            var paper = Box("Transcript", interviewPage, Paper);
            Place(paper, tx, ty, tw, th);
            Place(Label(paper, display, 22, Ink, speaker.Name).rectTransform, 13, 2, tw - 26, 41);
            Place(Box("Transcript rule", paper, Rule), 13, 43, tw - 26, 1);
            transcriptView = Box("Transcript viewport", paper, Paper, true);
            Place(transcriptView, 0, 48, tw, th - 48);
            transcriptView.gameObject.AddComponent<RectMask2D>();
            transcriptScroll = transcriptView.gameObject.AddComponent<ScrollRect>();
            transcriptScroll.horizontal = false;
            transcriptScroll.movementType = ScrollRect.MovementType.Clamped;
            transcriptScroll.viewport = transcriptView;
            transcriptPaper = Node("Statements", transcriptView);
            transcriptScroll.content = transcriptPaper;
            float y = 0;
            if (interviews.TryGetValue(speaker.Id, out var statements))
            {
                foreach (var statement in statements)
                    y += AddStatement(StatementText(statement), y, tw);
            }
            else if (interviewError != null)
                y += AddStatement(Interview(interviewError), y, tw);
            Place(transcriptPaper, 0, 0, tw, Mathf.Max(th - 48, y));
            string action = closed ? "closed" : statements != null ? "recorded" : pending ? "waiting" :
                interviewError != null ? "retry" : "ask";
            askButton = InterviewControl(interviewPage, action, new Rect(tx, h - 53, tw, 44), Brass, InterviewSpeaker);
            askText = askButton.GetComponentInChildren<TMP_Text>();
            askButton.interactable = !closed && statements == null && !pending;
            if (!reduced && reveal && transcript.Count != 0)
            {
                askText.text = Interview("skip");
                askButton.interactable = true;
                typing = StartCoroutine(TypeTranscript());
            }
        }

        private float AddStatement(string text, float y, float width)
        {
            var label = Label(transcriptPaper, body, 17, Ink, text, TextAlignmentOptions.TopLeft);
            label.enableAutoSizing = false;
            label.fontSize = 17;
            float height = Mathf.Ceil(label.GetPreferredValues(text, width - 48, 0).y) + 16;
            Place(Box("Quote mark", transcriptPaper, Stamp), 14, y + 4, 3, 15);
            Place(label.rectTransform, 25, y + 3, width - 48, height);
            transcript.Add(label);
            return height;
        }

        private string StatementText(PublicStatement statement)
        {
            if (statement.Text.Params == null) return copy.T(statement.Text);
            var args = new Dictionary<string, object>(statement.Text.Params);
            if (args.TryGetValue("room", out var room)) args["room"] = copy.T("case.room." + room);
            if (args.TryGetValue("o", out var subject))
                args["o"] = Array.Find(suspects, p => p.Id == subject?.ToString())?.Name ?? subject;
            return copy.T(statement.Text.Key, args);
        }

        private async void InterviewSpeaker()
        {
            if (typing != null)
            {
                FinishTyping();
                askButton.interactable = false;
                askText.text = Interview("recorded");
                return;
            }
            if (pending || closed || interviews.ContainsKey(speaker.Id)) return;
            var person = speaker;
            pending = true;
            interviewError = null;
            DrawInterview();
            try
            {
                var result = await bridge.Ask(new AskRequest { SuspectId = person.Id });
                if (this == null) return;
                if (result.SuspectId != person.Id || Array.Exists(result.Statements, s => s.SuspectId != person.Id))
                    throw new InvalidOperationException("Interview returned a different suspect.");
                interviews[person.Id] = result.Statements;
            }
            catch (ApiRequestException error) when (error.Code is "CASE_EXPIRED" or "CASE_ALREADY_FINISHED")
            {
                if (this == null) return;
                closed = true;
                foreach (var prop in props) prop.Button.interactable = false;
                UpdateDesk();
                retry.gameObject.SetActive(true);
                interviewError = "reopen";
            }
            catch (Exception)
            {
                if (this != null) interviewError = "error";
            }
            finally
            {
                if (this != null)
                {
                    pending = false;
                    if (booth.gameObject.activeSelf)
                    {
                        bool reveal = speaker == person && interviews.ContainsKey(person.Id);
                        DrawInterview(reveal);
                        if (keyboard) EventSystem.current.SetSelectedGameObject(
                            (askButton.interactable ? askButton : leaveBooth).gameObject);
                    }
                }
            }
        }

        private IEnumerator TypeTranscript()
        {
            foreach (var line in transcript) line.maxVisibleCharacters = 0;
            foreach (var line in transcript)
            {
                line.ForceMeshUpdate();
                for (float chars = 0; chars < line.textInfo.characterCount; chars += Time.unscaledDeltaTime * 75)
                {
                    line.maxVisibleCharacters = (int)chars;
                    yield return null;
                }
                line.maxVisibleCharacters = int.MaxValue;
            }
            typing = null;
            askButton.interactable = false;
            askText.text = Interview("recorded");
        }

        private void FinishTyping()
        {
            if (typing == null) return;
            StopCoroutine(typing);
            typing = null;
            foreach (var line in transcript) line.maxVisibleCharacters = int.MaxValue;
        }

        private Button InterviewControl(Transform parent, string key, Rect rect, Color fill, Action action)
        {
            var button = Control(Interview(key), parent, fill, action);
            Place((RectTransform)button.transform, rect);
            Place(Label(button.transform, display, 17, Ink, Interview(key), TextAlignmentOptions.Center).rectTransform,
                4, 0, rect.width - 8, rect.height);
            interviewOrder.Add(button);
            return button;
        }

        private static void DrawAvatar(Transform parent, PublicSuspect person, float x, float y, float w, float h)
        {
            var rect = Node("Portrait " + person.Id, parent);
            Place(rect, x, y, w, h);
            rect.gameObject.AddComponent<SuspectAvatar>().SetLook(person.Look);
        }
    }
}
