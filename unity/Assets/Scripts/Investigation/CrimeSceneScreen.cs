using System;
using System.Collections;
using System.Collections.Generic;
using CaseClosed.Api;
using CaseClosed.Localization;
using TMPro;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;

namespace CaseClosed.Investigation
{
    [RequireComponent(typeof(DevvitBridge))]
    public sealed class CrimeSceneScreen : MonoBehaviour
    {
        private static readonly Color Paper = new Color32(243, 236, 222, 255);
        private static readonly Color Manila = new Color32(229, 217, 194, 255);
        private static readonly Color Ink = new Color32(40, 34, 30, 255);
        private static readonly Color Rust = new Color32(152, 47, 41, 255);
        private static readonly Color Focus = new Color32(19, 85, 131, 255);

        private readonly List<(PublicSceneObject item, Button button, TMP_Text mark)> hotspots = new();
        private readonly List<Button> tabOrder = new();
        private DevvitBridge bridge;
        private StringTable copy;
        private CrimeSceneProgress progress;
        private TMP_FontAsset bodyFont;
        private TMP_FontAsset displayFont;
        private RectTransform panel;
        private RectTransform room;
        private RectTransform tray;
        private ScrollRect scroll;
        private TMP_Text title;
        private TMP_Text report;
        private TMP_Text trayTitle;
        private TMP_Text count;
        private Button retry;
        private bool pending;
        private bool done;
        private int width;
        private int height;

        private void Awake()
        {
            bridge = GetComponent<DevvitBridge>();
            displayFont = TMP_FontAsset.CreateFontAsset(Resources.Load<Font>("CrimeScene/Oswald-600-latin"));
            bodyFont = TMP_FontAsset.CreateFontAsset(Resources.Load<Font>("CrimeScene/WorkSans-400-latin"));
            BuildScreen();
            OpenCase();
        }

        private void BuildScreen()
        {
            var canvas = new GameObject("Investigation canvas", typeof(RectTransform), typeof(Canvas),
                typeof(GraphicRaycaster)).GetComponent<Canvas>();
            canvas.transform.SetParent(transform, false);
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;

            var viewport = Box("Viewport", canvas.transform, Ink);
            viewport.anchorMin = Vector2.zero;
            viewport.anchorMax = Vector2.one;
            viewport.offsetMin = Vector2.zero;
            viewport.offsetMax = Vector2.zero;
            viewport.gameObject.AddComponent<RectMask2D>();
            scroll = viewport.gameObject.AddComponent<ScrollRect>();
            scroll.horizontal = false;
            scroll.movementType = ScrollRect.MovementType.Clamped;
            scroll.viewport = viewport;
            panel = Box("Case file", viewport, Paper);
            scroll.content = panel;

            var brand = Label("CaseClosed", panel, 13);
            Place(brand.rectTransform, 17, 8, 200, 19);
            title = Label("Crime scene", panel, 25, true);
            Place(title.rectTransform, 17, 25, 280, 33);

            room = SetParent("Office", panel);
            var art = room.gameObject.AddComponent<RawImage>();
            art.texture = Resources.Load<Texture2D>("CrimeScene/Office");
            art.raycastTarget = false;

            report = Label("Opening the case file…", panel, 14);
            retry = MakeButton("Retry", panel, Rust, out var retryLabel);
            retryLabel.text = "Try again";
            retryLabel.color = Color.white;
            retry.onClick.AddListener(OpenCase);
            retry.gameObject.SetActive(false);

            tray = Box("Evidence tray", panel, Manila);
            trayTitle = Label("", tray, 20, true);
            count = Label("", tray, 13);
            count.alignment = TextAlignmentOptions.Right;
            tray.gameObject.SetActive(false);

            if (EventSystem.current == null)
                new GameObject("Investigation input", typeof(EventSystem), typeof(StandaloneInputModule))
                    .transform.SetParent(transform, false);
            Reflow();
        }

        private async void OpenCase()
        {
            if (pending)
                return;
            pending = true;
            retry.gameObject.SetActive(false);
            report.text = copy?.T("ui.scene.loading") ?? "Opening the case file…";
            try
            {
                copy ??= await StringTable.Load("en");
                var init = await bridge.Init();
                if (this == null)
                    return;
                copy.Language = init.User.Lang;
                title.text = copy.T("ui.scene.title");
                report.text = copy.T("ui.scene.hint");
                done = init.Session.Done;
                progress = new CrimeSceneProgress(init.Session);
                foreach (var (_, button, _) in hotspots)
                    Destroy(button.gameObject);
                hotspots.Clear();
                tabOrder.Clear();
                foreach (var item in init.Case.SceneObjects)
                {
                    if (!CrimeSceneLayout.HasHotspot(item.ObjectId))
                        continue;
                    var button = MakeButton(Localized(item.Label, "ui.scene.object." + item.ObjectId), panel, Ink, out var mark, hotspot: true);
                    button.interactable = !done;
                    button.onClick.AddListener(() => Inspect(item));
                    hotspots.Add((item, button, mark));
                    tabOrder.Add(button);
                }
                tray.gameObject.SetActive(true);
                trayTitle.text = copy.T("ui.scene.tray");
                Reflow();
                DrawProgress();
            }
            catch (Exception)
            {
                if (this == null)
                    return;
                report.text = copy?.T("ui.scene.unavailable") ?? "Could not open the case file.";
                retry.GetComponentInChildren<TMP_Text>().text = copy?.T("ui.scene.retry") ?? "Try again";
                retry.gameObject.SetActive(true);
            }
            finally
            {
                pending = false;
            }
        }

        private async void Inspect(PublicSceneObject item)
        {
            if (pending || done)
                return;
            pending = true;
            try
            {
                var result = await bridge.Inspect(new InspectRequest { ObjectId = item.Id });
                if (this == null)
                    return;
                if (result.ObjectId != item.Id)
                    throw new InvalidOperationException("Inspection response did not match the selected hotspot.");
                bool added = progress.Apply(result);
                report.text = Localized(result.Text, result.Evidence == null
                    ? "ui.scene.decoy"
                    : "ui.scene.found", result.Evidence);
                DrawProgress(added ? result.Evidence.Id : null);
            }
            catch (ApiRequestException error) when (error.Code is "CASE_EXPIRED" or "CASE_ALREADY_FINISHED")
            {
                if (this != null)
                {
                    done = true;
                    foreach (var (_, button, _) in hotspots)
                        button.interactable = false;
                    report.text = copy.T("ui.scene.unavailable");
                    retry.gameObject.SetActive(true);
                }
            }
            catch (Exception)
            {
                if (this != null)
                    report.text = copy.T("ui.scene.inspectError");
            }
            finally
            {
                pending = false;
            }
        }

        private string Localized(LocText source, string fallback, PublicEvidence evidence = null)
        {
            if (source != null)
            {
                var value = copy.T(source);
                if (value != "[" + source.Key + "]")
                    return value;
            }
            return evidence == null ? copy.T(fallback) :
                copy.T(fallback, new Dictionary<string, object>
                {
                    ["name"] = Localized(evidence.Name, "ui.scene.evidence." + evidence.Kind)
                });
        }

        private void DrawProgress(string newEvidenceId = null)
        {
            foreach (var (item, button, mark) in hotspots)
            {
                bool inspected = item.Inspected || progress.WasInspected(item.Id);
                mark.text = inspected ? "–" : "+";
                bool found = progress.FoundEvidenceAt(item.Id) || item.FoundEvidenceId != null;
                button.image.color = found ? Rust : inspected ? new Color32(102, 87, 77, 255) : Ink;
            }

            while (tray.childCount > 2)
            {
                var child = tray.GetChild(tray.childCount - 1);
                child.SetParent(null, false);
                Destroy(child.gameObject);
            }

            var evidence = progress.Evidence;
            count.text = copy.T("ui.scene.count", new Dictionary<string, object> { ["count"] = evidence.Count });
            if (evidence.Count == 0)
            {
                var empty = Label(copy.T("ui.scene.empty"), tray, 14);
                Place(empty.rectTransform, 16, 40, panel.rect.width - 32, 38);
                return;
            }

            float cardWidth = (panel.rect.width - 42f) / 2f;
            for (int i = 0; i < evidence.Count; i++)
            {
                var item = evidence[i];
                var card = Box("Evidence " + item.Id, tray, Paper);
                Place(card, 16 + (i % 2) * (cardWidth + 10), 41 + (i / 2) * 33, cardWidth, 29);
                Place(Box("Evidence accent", card, Rust), 0, 0, 3, 29);
                var note = Label(Localized(item.Name, "ui.scene.evidence." + item.Kind), card, 13);
                Place(note.rectTransform, 9, 0, cardWidth - 16, 28);
                if (item.Id == newEvidenceId)
                    StartCoroutine(ShowCard(card.gameObject.AddComponent<CanvasGroup>()));
            }
        }

        private static IEnumerator ShowCard(CanvasGroup group)
        {
            const float duration = .18f;
            for (float time = 0; time < duration && group != null; time += Time.unscaledDeltaTime)
            {
                group.alpha = time / duration;
                yield return null;
            }
            if (group != null)
                group.alpha = 1;
        }

        private void Update()
        {
            if (width != Screen.width || height != Screen.height)
            {
                Reflow();
                if (progress != null)
                    DrawProgress();
            }

            foreach (var button in tabOrder)
                button.targetGraphic.GetComponent<Outline>().enabled = EventSystem.current.currentSelectedGameObject == button.gameObject;

            if (!done && tabOrder.Count != 0 && !retry.gameObject.activeSelf && Input.GetKeyDown(KeyCode.Tab))
            {
                int index = tabOrder.FindIndex(button => button.gameObject == EventSystem.current.currentSelectedGameObject);
                bool backwards = Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift);
                int next = index < 0 ? (backwards ? tabOrder.Count - 1 : 0)
                    : (index + (backwards ? -1 : 1) + tabOrder.Count) % tabOrder.Count;
                EventSystem.current.SetSelectedGameObject(tabOrder[next].gameObject);
                if (!pending)
                    report.text = tabOrder[next].name;
            }
        }

        private void Reflow()
        {
            width = Screen.width;
            height = Screen.height;
            var layout = new CrimeSceneLayout(width, height);
            scroll.vertical = layout.ContentHeight > height;
            Place(panel, (width - layout.PanelWidth) / 2f, Mathf.Max(0, (height - layout.ContentHeight) / 2f),
                layout.PanelWidth, layout.ContentHeight);
            Place(room, layout.Room.x, layout.Room.y, layout.Room.width, layout.Room.height);
            foreach (var (item, button, mark) in hotspots)
            {
                var target = layout.Hotspot(item.ObjectId);
                Place((RectTransform)button.transform, target.x, target.y, target.width, target.height);
                Place(mark.rectTransform, 0, 0, target.width, target.height);
            }
            float reportY = layout.Room.yMax;
            Place(report.rectTransform, 16, reportY, layout.PanelWidth - 32, CrimeSceneLayout.Report);
            Place((RectTransform)retry.transform, layout.PanelWidth - 132, 10, 116, 44);
            Place(tray, 0, reportY + CrimeSceneLayout.Report, layout.PanelWidth, CrimeSceneLayout.Tray);
            Place(trayTitle.rectTransform, 16, 7, layout.PanelWidth - 120, 28);
            Place(count.rectTransform, layout.PanelWidth - 112, 8, 96, 27);
        }

        private Button MakeButton(string label, Transform parent, Color fill, out TMP_Text text, bool hotspot = false)
        {
            var rect = Box(label, parent, hotspot ? Color.clear : fill);
            var visible = rect;
            if (hotspot)
            {
                visible = Box("Marker", rect, fill);
                Place(visible, 10, 10, 24, 24);
                var outline = visible.gameObject.AddComponent<Outline>();
                outline.effectColor = Focus;
                outline.effectDistance = new Vector2(2, 2);
                outline.enabled = false;
            }
            var button = rect.gameObject.AddComponent<Button>();
            var colours = button.colors;
            colours.highlightedColor = Color.white;
            colours.selectedColor = new Color32(141, 195, 230, 255);
            colours.pressedColor = new Color32(201, 175, 134, 255);
            button.colors = colours;
            button.targetGraphic = visible.GetComponent<Image>();
            text = Label("", rect, 19);
            text.color = Paper;
            text.alignment = TextAlignmentOptions.Center;
            text.rectTransform.anchorMax = Vector2.one;
            text.rectTransform.offsetMin = Vector2.zero;
            text.rectTransform.offsetMax = Vector2.zero;
            return button;
        }

        private TMP_Text Label(string value, Transform parent, float maximum, bool heading = false)
        {
            var rect = SetParent("Label", parent);
            var text = rect.gameObject.AddComponent<TextMeshProUGUI>();
            text.font = heading ? displayFont : bodyFont;
            text.richText = false;
            text.raycastTarget = false;
            text.enableAutoSizing = true;
            text.fontSizeMin = 12;
            text.fontSizeMax = maximum;
            text.color = Ink;
            text.alignment = TextAlignmentOptions.MidlineLeft;
            text.text = value;
            return text;
        }

        private static RectTransform Box(string name, Transform parent, Color color)
        {
            var rect = SetParent(name, parent);
            rect.gameObject.AddComponent<Image>().color = color;
            return rect;
        }

        private static RectTransform SetParent(string name, Transform parent)
        {
            var rect = new GameObject(name, typeof(RectTransform)).GetComponent<RectTransform>();
            rect.SetParent(parent, false);
            rect.anchorMin = rect.anchorMax = rect.pivot = new Vector2(0, 1);
            return rect;
        }

        private static void Place(RectTransform rect, float x, float top, float width, float height)
        {
            rect.anchorMin = rect.anchorMax = new Vector2(0, 1);
            rect.anchoredPosition = new Vector2(x, -top);
            rect.sizeDelta = new Vector2(width, height);
        }
    }
}
