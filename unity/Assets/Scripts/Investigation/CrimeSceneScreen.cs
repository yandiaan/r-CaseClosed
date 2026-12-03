using System;
using System.Collections;
using System.Collections.Generic;
using CaseClosed.Api;
using CaseClosed.Localization;
using TMPro;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;
using static CaseClosed.Investigation.StudioGraphics;

namespace CaseClosed.Investigation
{
    [RequireComponent(typeof(DevvitBridge))]
    public sealed partial class CrimeSceneScreen : MonoBehaviour
    {
        private sealed class Prop
        {
            public PublicSceneObject Item;
            public Button Button;
            public RawImage Image;
            public RectTransform Shadow;
            public string Name;
        }

        private readonly List<Prop> props = new();
        private DevvitBridge bridge;
        private StringTable copy;
        private CrimeSceneProgress progress;
        private TMP_FontAsset body, display;
        private RectTransform root, panel, viewport, room, header, desk, status, frame, focus, panRail, panThumb;
        private TMP_Text location, caseNo, tally, report;
        private Button retry;
        private ScrollRect pan;
        private CrimeSceneLayout layout;
        private bool pending, closed, journal, reduced;
        private int width, height;
        private Coroutine hint, motion;
        private RawImage flying;
        private Prop lifted, selectedSearch;
        private StudioSignal signal;
        private string caseNumber;
        private string venue = "radio";
        private Texture2D studioArt, venueArt;

#if UNITY_WEBGL && !UNITY_EDITOR
        [System.Runtime.InteropServices.DllImport("__Internal")]
        private static extern int CaseClosedReducedMotion();
#endif

        private StudioAudio audioCues;

        private void OnDestroy() => audioCues?.Release();

        private void Awake()
        {
            bridge = GetComponent<DevvitBridge>();
            if (FindFirstObjectByType<AudioListener>() == null) gameObject.AddComponent<AudioListener>();
            audioCues = new StudioAudio(gameObject);
            display = TMP_FontAsset.CreateFontAsset(Resources.Load<Font>("CrimeScene/Oswald-600-latin"));
            body = TMP_FontAsset.CreateFontAsset(Resources.Load<Font>("CrimeScene/WorkSans-400-latin"));
#if UNITY_WEBGL && !UNITY_EDITOR
            reduced = CaseClosedReducedMotion() != 0;
#endif
            var canvas = new GameObject("Studio", typeof(RectTransform), typeof(Canvas), typeof(GraphicRaycaster));
            canvas.transform.SetParent(transform, false);
            canvas.GetComponent<Canvas>().renderMode = RenderMode.ScreenSpaceOverlay;
            root = Box("Backdrop", canvas.transform, Ink);
            panel = Node("Investigation", root);
            header = Box("Station sign", panel, Ink);
            location = Label(header, display, 28, Paper, "CaseClosed");
            caseNo = Label(header, body, 13, Brass);
            var headerEdge = Box("Station trim", header, Rule);
            headerEdge.anchorMax = Vector2.one;
            headerEdge.anchorMin = new Vector2(0, 1);
            headerEdge.sizeDelta = new Vector2(0, 1);
            viewport = Box("Studio window", panel, Ink, true);
            viewport.gameObject.AddComponent<RectMask2D>();
            room = Art("Studio", viewport).rectTransform;
            studioArt = (Texture2D)room.GetComponent<RawImage>().texture;
            room.GetComponent<RawImage>().raycastTarget = true;
            pan = viewport.gameObject.AddComponent<ScrollRect>();
            pan.viewport = viewport;
            pan.content = room;
            pan.vertical = false;
            pan.movementType = ScrollRect.MovementType.Clamped;
            pan.decelerationRate = .055f;
            pan.onValueChanged.AddListener(_ => MoveThumb());
            signal = new StudioSignal(room, display);
            frame = Corners(room, Brass);
            frame.gameObject.SetActive(false);
            status = Box("Observation", panel, ConsoleGreen);
            report = Label(status, body, 15, Paper, "Opening case…");
            Place(Box("Note marker", status, Brass), 10, 12, 2, 18);
            panRail = Box("Pan track", viewport, ConsoleGreen);
            panThumb = Box("Visible area", panRail, Brass);
            desk = Box("Field notes", panel, Paper);
            BuildDesk();
            BuildInterview();
            retry = Control("Retry", header, Stamp, OpenCase);
            Place(Label(retry.transform, display, 16, Paper, "Retry", TextAlignmentOptions.Center).rectTransform, 0, 0, 94, 44);
            retry.gameObject.SetActive(false);
            focus = Corners(panel, Brass);
            focus.gameObject.SetActive(false);
            if (EventSystem.current == null)
                new GameObject("Input", typeof(EventSystem), typeof(StandaloneInputModule)).transform.SetParent(transform, false);
            Reflow();
            OpenCase();
        }

        private async void OpenCase()
        {
            if (pending) return;
            pending = true;
            retry.gameObject.SetActive(false);
            try
            {
                copy ??= await StringTable.Load("en");
                var init = await bridge.Init();
                if (this == null) return;
                copy.Language = init.User.Lang;
                retry.GetComponentInChildren<TMP_Text>().text = T("retry");
                caseNumber = init.Case.CaseNo.ToString("000");
                venue = init.Case.Venue ?? "radio";
                venueArt = venue switch
                {
                    "archive" => Resources.Load<Texture2D>("CrimeScene/HarborArchive"),
                    "rail" => Resources.Load<Texture2D>("CrimeScene/StationLostProperty"),
                    "cinema" => Resources.Load<Texture2D>("CrimeScene/CinemaProjectionBooth"),
                    _ => studioArt
                };
                if (venueArt == null) throw new InvalidOperationException("The scene illustration could not be loaded.");
                room.GetComponent<RawImage>().texture = venueArt;
                signal.Show(venue == "radio");
                progress = new CrimeSceneProgress(init.Session);
                LoadInterview(init);
                closed = init.Session.Done;
                StopHint();
                ClearMotion();
                foreach (var prop in props) Destroy(prop.Button.gameObject);
                props.Clear();
                selectedSearch = null;
                foreach (var item in init.Case.SceneObjects)
                {
                    if (!CrimeSceneLayout.HasHotspot(item.ObjectId)) continue;
                    var prop = new Prop { Item = item, Name = Localized(item.Label, "ui.scene.object." + item.ObjectId) };
                    prop.Button = Control(prop.Name, room, Color.clear, () => Inspect(prop));
                    if (!CrimeSceneLayout.TryGetPrintUv(venue, item.ObjectId, out _))
                    {
                        prop.Shadow = Node("Contact", prop.Button.transform);
                        prop.Shadow.gameObject.AddComponent<ContactShadow>().raycastTarget = false;
                        prop.Image = Art(item.ObjectId, prop.Button.transform);
                        prop.Image.raycastTarget = true;
                    }
                    prop.Button.interactable = !closed;
                    props.Add(prop);
                }
                // Put the desk and chair in the opening mobile view on the first search strip.
                string[] searchOrder = venue switch
                {
                    "archive" => new[] { "mug", "drawer", "monitor", "laptop", "chair", "plant", "trash" },
                    "rail" => new[] { "chair", "mug", "monitor", "drawer", "laptop", "plant", "trash" },
                    "cinema" => new[] { "trash", "mug", "monitor", "laptop", "drawer", "chair", "plant" },
                    _ => new[] { "mug", "chair", "laptop", "drawer", "plant", "monitor", "trash" }
                };
                props.Sort((a, b) => Array.IndexOf(searchOrder, a.Item.ObjectId).CompareTo(Array.IndexOf(searchOrder, b.Item.ObjectId)));
                location.text = T(venue == "radio" ? "studio" : venue);
                caseNo.text = T("caseNo") + " " + caseNumber;
                journal = closed || Remaining() == 0;
                report.text = closed || Remaining() == 0 ? T("searched") : T(pan.horizontal ? "searchHint" : "searchStill");
                Reflow();
                if (pan.horizontal && venue is "rail" or "cinema")
                    pan.horizontalNormalizedPosition = venue == "rail" ? .29f : .46f;
            }
            catch (Exception)
            {
                if (this == null) return;
                report.text = copy?.T("ui.scene.unavailable") ?? "Could not open the case file.";
                retry.GetComponentInChildren<TMP_Text>().text = copy?.T("ui.scene.retry") ?? "Try again";
                retry.gameObject.SetActive(true);
            }
            finally { pending = false; }
        }

        private bool Seen(Prop prop) => prop.Item.Inspected || progress.WasInspected(prop.Item.Id);
        private int Remaining() => props.FindAll(p => !Seen(p)).Count;
        private string T(string key) => copy.T("ui.scene." + key);

        private RawImage PropThumbnail(string id, Transform parent)
        {
            var image = Art(id, parent);
            if (CrimeSceneLayout.TryGetPrintUv(venue, id, out var uv))
            {
                image.texture = venueArt;
                image.uvRect = uv;
            }
            return image;
        }
        private string Localized(LocText source, string fallback)
        {
            if (source != null && copy.HasCurrentTranslation(source.Key))
            {
                var translated = copy.T(source);
                if (translated != "[" + source.Key + "]") return translated;
            }
            return copy.T(fallback);
        }

        private async void Inspect(Prop prop)
        {
            if (pending || closed) return;
            if (Seen(prop))
            {
                foreach (var ev in progress.Evidence)
                    if (ev.ObjectId == prop.Item.Id) { ReadEvidence(ev); return; }
                report.text = prop.Name + " · " + T("decoy");
                return;
            }
            pending = true;
            StopHint();
            report.text = prop.Name + "…";
            try
            {
                var result = await bridge.Inspect(new InspectRequest { ObjectId = prop.Item.Id });
                if (this == null) return;
                if (result.ObjectId != prop.Item.Id) throw new InvalidOperationException("Inspection returned a different object.");
                bool added = progress.Apply(result);
                if (selectedSearch == prop) selectedSearch = null;
                if (result.Evidence == null) report.text = prop.Name + " · " + Localized(result.Text, "ui.scene.decoy");
                else
                {
                    ReadEvidence(result.Evidence);
                    if (added) audioCues.Play(StudioAudio.Cue.Paper);
                }
                if (Remaining() == 0) journal = true;
                UpdateDesk();
                ClearMotion();
                if (!reduced) motion = StartCoroutine(Collect(prop, added));
            }
            catch (ApiRequestException error) when (error.Code is "CASE_EXPIRED" or "CASE_ALREADY_FINISHED")
            {
                if (this == null) return;
                closed = true;
                foreach (var p in props) p.Button.interactable = false;
                journal = true;
                UpdateDesk();
                report.text = T("reopen");
                retry.gameObject.SetActive(true);
            }
            catch (Exception)
            {
                if (this != null) report.text = T("inspectError");
            }
            finally { pending = false; }
        }

        private void ReadEvidence(PublicEvidence ev)
        {
            var name = Localized(ev.Name, "ui.scene.evidence." + ev.Kind);
            var observation = copy.HasCurrentTranslation(ev.FoundText?.Key) ? SceneText(ev.FoundText) : "";
            var prop = props.Find(p => p.Item.Id == ev.ObjectId);
            report.text = observation.Length > 0 && observation != "[" + ev.FoundText.Key + "]"
                ? observation : (prop == null ? name : prop.Name + " · " + name);
        }

        private string SceneText(LocText text)
        {
            if (text.Params == null || !text.Params.TryGetValue("room", out var roomId)) return copy.T(text);
            var args = new Dictionary<string, object>(text.Params) { ["room"] = copy.T("case.room." + roomId) };
            return copy.T(text.Key, args);
        }

        private void ClearMotion()
        {
            if (motion != null) StopCoroutine(motion);
            motion = null;
            if (flying != null) Destroy(flying.gameObject);
            if (lifted != null && lifted.Image != null) lifted.Image.rectTransform.localRotation = Quaternion.identity;
            lifted = null;
        }

        private IEnumerator Collect(Prop prop, bool evidence)
        {
            lifted = prop;
            var art = prop.Image != null ? prop.Image.rectTransform : null;
            var target = (RectTransform)prop.Button.transform;
            var start = (Vector2)panel.InverseTransformPoint(target.TransformPoint(target.rect.center));
            var tab = (RectTransform)bookTab.transform;
            var end = (Vector2)panel.InverseTransformPoint(tab.TransformPoint(tab.rect.center));
            if (evidence)
            {
                flying = PropThumbnail(prop.Item.ObjectId, panel);
                flying.rectTransform.pivot = new Vector2(.5f, .5f);
            }
            for (float t = 0; t < 1; t += Time.unscaledDeltaTime / .39f)
            {
                if (art != null) art.localRotation = Quaternion.Euler(0, 0, Mathf.Sin(t * Mathf.PI * 2) * (1 - t) * 6);
                if (evidence)
                {
                    float ease = Mathf.SmoothStep(0, 1, t);
                    flying.rectTransform.anchoredPosition = Vector2.Lerp(start, end, ease) + Vector2.up * (Mathf.Sin(t * Mathf.PI) * 30);
                    flying.rectTransform.sizeDelta = Vector2.one * Mathf.Lerp(44, 16, ease);
                    flying.color = new Color(1, 1, 1, Mathf.Clamp01((1 - t) * 5));
                }
                yield return null;
            }
            if (art != null) art.localRotation = Quaternion.identity;
            if (flying != null) Destroy(flying.gameObject);
            lifted = null;
            motion = null;
        }

        private void ShowHint(Prop prop)
        {
            if (prop == null || closed || pending || Seen(prop)) return;
            StopHint();
            report.text = prop.Name;
            hint = StartCoroutine(FindProp(prop));
        }

        private IEnumerator FindProp(Prop prop)
        {
            var target = layout.Hotspot(prop.Item.ObjectId);
            float from = pan.horizontalNormalizedPosition, to = CameraAt(target);
            pan.StopMovement();
            Place(frame, target);
            frame.SetAsLastSibling();
            frame.gameObject.SetActive(true);
            for (float t = 0; t < 1; t += Time.unscaledDeltaTime / .26f)
            {
                pan.horizontalNormalizedPosition = reduced ? to : Mathf.SmoothStep(from, to, t);
                yield return null;
            }
            pan.horizontalNormalizedPosition = to;
            yield return new WaitForSecondsRealtime(1.65f);
            frame.gameObject.SetActive(false);
            hint = null;
        }

        private float CameraAt(Rect target) => Mathf.Clamp01((target.center.x - layout.View.width / 2) /
            Mathf.Max(1, layout.Room.width - layout.View.width));

        private void StopHint()
        {
            if (hint != null) StopCoroutine(hint);
            hint = null;
            frame.gameObject.SetActive(false);
        }

        private void MoveThumb()
        {
            if (panThumb == null) return;
            float railWidth = panRail.rect.width;
            float visible = Mathf.Clamp01(layout.View.width / Mathf.Max(1, layout.Room.width));
            Place(panThumb, (railWidth - railWidth * visible) * Mathf.Clamp01(pan.horizontalNormalizedPosition), 0,
                railWidth * visible, 3);
        }

        private void Reflow()
        {
            float offset = width == 0 ? .44f : Mathf.Clamp01(pan.horizontalNormalizedPosition);
            width = Screen.width;
            height = Screen.height;
            layout = new CrimeSceneLayout(width, height, venue);
            Place(root, 0, 0, width, height);
            Place(panel, (width - layout.PanelWidth) / 2, 0, layout.PanelWidth, height);
            Place(header, 0, 0, layout.PanelWidth, CrimeSceneLayout.Header);
            Place(caseNo.rectTransform, 15, 3, layout.PanelWidth - 156, 19);
            Place(location.rectTransform, 14, 17, layout.PanelWidth - 156, 34);
            Place((RectTransform)retry.transform, layout.PanelWidth - 102, 6, 94, 44);
            Place(viewport, layout.View);
            Place(room, layout.Room);
            signal.Resize(layout.Room);
            foreach (var p in props)
            {
                var target = layout.Hotspot(p.Item.ObjectId);
                var art = layout.Art(p.Item.ObjectId);
                Place((RectTransform)p.Button.transform, target);
                if (p.Image == null) continue;
                Place(p.Shadow, art.x - target.x - art.width * .09f, art.yMax - target.y - art.height * .09f,
                    art.width * 1.1f, art.height * .14f);
                Place(p.Image.rectTransform, art.x - target.x, art.y - target.y, art.width, art.height);
            }
            pan.horizontal = layout.Room.width > layout.View.width + 1;
            pan.horizontalNormalizedPosition = offset;
            Place(panRail, layout.View.width / 2 - 50, layout.View.height - 9, 100, 3);
            panRail.gameObject.SetActive(pan.horizontal);
            MoveThumb();
            Place(status, 0, layout.View.yMax, layout.View.width, CrimeSceneLayout.Status);
            Place(report.rectTransform, 21, 1, layout.View.width - 33, CrimeSceneLayout.Status - 2);
            Place(desk, layout.Desk);
            LayoutDesk();
            LayoutInterview();
            if (progress != null) UpdateDesk();
        }
    }
}
