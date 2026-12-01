using System;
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
            enterBooth = Control("Interviews", header, ConsoleGreen, () =>
            {
                audioCues.Play(StudioAudio.Cue.Dial);
                booth.gameObject.SetActive(true);
                DrawInterview();
                EventSystem.current.SetSelectedGameObject(leaveBooth.gameObject);
            });
            enterText = Label(enterBooth.transform, display, 17, Paper);
            Place(Box("Mic head", enterBooth.transform, Brass), 13, 11, 6, 11);
            Place(Box("Mic yoke", enterBooth.transform, Brass), 11, 23, 10, 2);
            Place(Box("Mic stem", enterBooth.transform, Brass), 15, 24, 2, 6);
            Place(Box("Mic base", enterBooth.transform, Brass), 12, 30, 8, 2);
            Place(Box("Interview key edge", enterBooth.transform, Brass), 0, 41, 126, 2);
            enterBooth.gameObject.SetActive(false);
            booth = Box("Interview room", panel, Ink, true);
            booth.gameObject.SetActive(false);
        }

        private void LoadInterview(InitResponse init)
        {
            suspects = init.Case.Suspects;
            credibility = init.Session.Credibility;
            maxCredibility = init.Session.MaxCredibility;
            challenge = null;
            exhibit = null;
            feedback = null;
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
            float x = layout.PanelWidth - 138;
            Place((RectTransform)enterBooth.transform, x, 6, 126, 44);
            Place(enterText.rectTransform, 29, 0, 91, 43);
            Place(booth, 0, 0, layout.PanelWidth, Screen.height);
            if (booth.gameObject.activeSelf && speaker != null) DrawInterview();
        }

        private void DrawInterview(bool reveal = false, bool bonusOnly = false)
        {
            FinishTyping();
            if (interviewPage != null)
            {
                interviewPage.gameObject.SetActive(false);
                Destroy(interviewPage.gameObject);
            }
            interviewOrder.Clear();
            speech.Clear();
            float w = layout.PanelWidth, h = Screen.height;
            bool landscape = w >= 610 || (w >= 490 && h < 460);
            interviewPage = Node("Interview desk", booth);
            Place(interviewPage, 0, 0, w, h);
            leaveBooth = InterviewControl(interviewPage, "back", new Rect(12, 6, 100, 44), Paper, () =>
            {
                FinishTyping();
                challenge = null;
                exhibit = null;
                booth.gameObject.SetActive(false);
                EventSystem.current.SetSelectedGameObject(enterBooth.gameObject);
            });
            Place(Label(interviewPage, display, 26, Paper, Interview("open"), TextAlignmentOptions.Center).rectTransform,
                114, 3, w - 223, 49);
            leaveBooth.interactable = !submitting;

            float cell = (w - 24) / suspects.Length;
            for (int i = 0; i < suspects.Length; i++)
            {
                var person = suspects[i];
                var selected = person == speaker;
                var card = Control(person.Name, interviewPage, selected ? Brass : ConsoleGreen, () =>
                {
                    if (pending) return;
                    challenge = null;
                    exhibit = null;
                    feedback = null;
                    audioCues.Play(StudioAudio.Cue.Dial);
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

            var soundButton = InterviewControl(interviewPage, audioCues.Muted ? "soundOff" : "soundOn",
                new Rect(w - 107, 6, 95, 44), ConsoleGreen, () =>
                {
                    audioCues.Toggle();
                    DrawInterview();
                    if (keyboard) EventSystem.current.SetSelectedGameObject(interviewOrder[1 + suspects.Length].gameObject);
                });
            soundButton.GetComponentInChildren<TMP_Text>().color = Paper;

            float rail = landscape ? Mathf.Min(270, w * .37f) : w;
            float portraitHeight = landscape ? h - 228 : Mathf.Clamp(h * .20f, 68, 148);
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
            var paper = Box("Transcript", interviewPage, ChatBackground);
            Place(paper, tx, ty, tw, th);
            Place(Label(paper, display, 20, Paper, challenge == null ? speaker.Name : Interview("pickEvidence")).rectTransform,
                13, 2, tw - 145, 39);
            Place(Label(paper, display, 14, Brass, Interview("credibility") + "  " + credibility + "/" + maxCredibility,
                TextAlignmentOptions.Right).rectTransform, tw - 127, 2, 114, 39);
            Place(Box("Transcript rule", paper, ConsoleGreen), 12, 42, tw - 24, 1);
            transcriptView = Box("Transcript viewport", paper, ChatBackground, true);
            Place(transcriptView, 0, 46, tw, th - 46);
            transcriptView.gameObject.AddComponent<RectMask2D>();
            transcriptScroll = transcriptView.gameObject.AddComponent<ScrollRect>();
            transcriptScroll.horizontal = false;
            transcriptScroll.movementType = ScrollRect.MovementType.Clamped;
            transcriptScroll.viewport = transcriptView;
            transcriptPaper = Node("Messages", transcriptView);
            transcriptScroll.content = transcriptPaper;
            float y = 5;
            interviews.TryGetValue(speaker.Id, out var statements);
            if (challenge != null)
                y = DrawExhibits(y, tw);
            else if (statements != null || pending)
            {
                y += ChatBubble(Interview("prompt"), y, tw, detective: true);
                if (statements != null)
                {
                    foreach (var statement in statements)
                        y += ChatBubble(StatementText(statement), y, tw, statement: statement);
                }
                else y += ChatBubble(Interview("waiting"), y, tw);
            }
            if (interviewError != null || feedback != null)
                y += ChatBubble(feedback ?? Interview(interviewError), y, tw, detective: true, showSpeaker: false);
            Place(transcriptPaper, 0, 0, tw, Mathf.Max(th - 46, y));

            float actionWidth = challenge == null ? tw : tw - 104;
            string action = challenge != null ? (submitting ? "waiting" : "submit") : closed ? "closed" :
                statements != null ? "recorded" : pending ? "waiting" : interviewError != null ? "retry" : "ask";
            Action act = challenge == null ? InterviewSpeaker : SubmitChallenge;
            askButton = InterviewControl(interviewPage, action, new Rect(tx, h - 53, actionWidth, 44), Brass, act);
            askText = askButton.GetComponentInChildren<TMP_Text>();
            askButton.interactable = !closed && !pending && (challenge == null ? statements == null : exhibit != null);
            if (challenge != null)
                InterviewControl(interviewPage, "cancel", new Rect(tx + actionWidth + 6, h - 53, 98, 44), Paper, () =>
                {
                    if (submitting) return;
                    challenge = null;
                    exhibit = null;
                    DrawInterview();
                });
            if (!reduced && reveal && speech.Count != 0)
            {
                askText.text = Interview("skip");
                askButton.interactable = true;
                typing = StartCoroutine(AnimateSpeech(bonusOnly ? speech.Count - 1 : 0));
            }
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
                ScrollToLatest();
                return;
            }
            if (pending || closed || interviews.ContainsKey(speaker.Id)) return;
            var person = speaker;
            audioCues.Play(StudioAudio.Cue.Dial);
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

        private void FinishTyping()
        {
            if (typing == null) return;
            StopCoroutine(typing);
            typing = null;
            foreach (var (text, group) in speech)
            {
                text.maxVisibleCharacters = int.MaxValue;
                group.alpha = 1;
                group.transform.localScale = Vector3.one;
            }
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
