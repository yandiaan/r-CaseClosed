using System.Collections.Generic;
using TMPro;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;
using static CaseClosed.Investigation.StudioGraphics;

namespace CaseClosed.Investigation
{
    public sealed partial class CrimeSceneScreen
    {
        private Button searchTab, bookTab, hintButton;
        private TMP_Text searchText, bookText, bookCount, hintText, empty;
        private RectTransform entries, underline, lens, track, fill;
        private readonly List<Button> entryButtons = new();
        private readonly List<Button> order = new();
        private bool keyboard;

        private static readonly Color TilePaper = new Color32(255, 239, 209, 255);
        private static readonly Color TileSelected = new Color32(250, 211, 150, 255);
        private const float TabHeight = 46;

        private void BuildDesk()
        {
            searchTab = Control("Search list", desk, ConsoleGreen, () => SwitchSheet(false));
            searchText = Label(searchTab.transform, display, 17, Paper);
            bookTab = Control("Evidence log", desk, ConsoleGreen, () => SwitchSheet(true));
            bookText = Label(bookTab.transform, display, 17, Paper);
            tally = Label(searchTab.transform, display, 14, Brass);
            bookCount = Label(bookTab.transform, display, 14, Brass);
            track = Box("Search progress", searchTab.transform, Rule);
            fill = Box("Objects inspected", track, Brass);
            for (int i = 0; i < 3; i++)
            {
                Place(Box("Check box", searchTab.transform, Brass), 9, 12 + 5 * i, 3, 3);
                Place(Box("List line", searchTab.transform, Paper), 14, 13 + 5 * i, 8, 1);
            }
            Place(Box("Notebook cover", bookTab.transform, Brass), 10, 10, 12, 16);
            Place(Box("Notebook spine", bookTab.transform, ConsoleGreen), 12, 10, 2, 16);
            Place(Box("Notebook label", bookTab.transform, Ink), 16, 14, 4, 2);
            hintButton = Control("Hint", desk, Brass, () => ShowHint(selectedSearch ?? props.Find(p => !Seen(p))));
            lens = Art("lens", hintButton.transform).rectTransform;
            hintText = Label(hintButton.transform, display, 16, Ink);
            underline = Box("Selected tab", desk, Brass);
            entries = Node("Index", desk);
            empty = Label(entries, body, 15, Ink);
            desk.gameObject.SetActive(false);
        }

        private void LayoutDesk()
        {
            float width = layout.Desk.width;
            const float hintWidth = 72;
            float tab = (width - hintWidth) / 2;
            Place((RectTransform)searchTab.transform, 0, 0, tab, TabHeight);
            Place((RectTransform)bookTab.transform, tab, 0, tab, TabHeight);
            Place(searchText.rectTransform, 27, 3, tab - 30, 24);
            Place(bookText.rectTransform, 27, 3, tab - 30, 24);
            Place(tally.rectTransform, 27, 25, 35, 16);
            Place(bookCount.rectTransform, 27, 25, 35, 16);
            Place(track, 62, 32, Mathf.Max(12, Mathf.Min(80, tab - 69)), 3);
            Place((RectTransform)hintButton.transform, 2 * tab, 0, hintWidth, TabHeight);
            Place(lens, 5, 11, 21, 24);
            Place(hintText.rectTransform, 28, 0, hintWidth - 30, TabHeight);
            Place(entries, 0, TabHeight, width, layout.Desk.height - TabHeight);
            Place(empty.rectTransform, 15, 4, width - 30, 60);
        }

        private void SwitchSheet(bool showJournal)
        {
            journal = showJournal;
            UpdateDesk();
            if (!showJournal && Remaining() == 0) report.text = T("searched");
        }

        private void UpdateDesk()
        {
            desk.gameObject.SetActive(true);
            foreach (var button in entryButtons)
            {
                button.gameObject.SetActive(false);
                Destroy(button.gameObject);
            }
            entryButtons.Clear();
            int left = Remaining();
            tally.text = (props.Count - left) + " / " + props.Count;
            searchText.text = T("search");
            bookText.text = T("book");
            bookCount.text = progress.Evidence.Count.ToString();
            float fraction = props.Count == 0 ? 0 : (float)(props.Count - left) / props.Count;
            Place(fill, 0, 0, track.rect.width * fraction, 3);
            hintText.text = T("lens");
            hintButton.interactable = left != 0 && !closed;
            float tab = ((RectTransform)searchTab.transform).rect.width;
            Place(underline, journal ? tab : 0, TabHeight - 3, tab, 3);
            searchTab.image.color = journal ? Ink : ConsoleGreen;
            bookTab.image.color = journal ? ConsoleGreen : Ink;
            bool noEntries = journal ? progress.Evidence.Count == 0 : left == 0;
            empty.gameObject.SetActive(noEntries);
            if (noEntries) empty.text = T(journal ? "empty" : "searched");
            if (journal)
            {
                foreach (var ev in progress.Evidence)
                {
                    var prop = props.Find(p => p.Item.Id == ev.ObjectId);
                    AddEntry(Localized(ev.Name, "ui.scene.evidence." + ev.Kind), prop?.Item.ObjectId, () => ReadEvidence(ev));
                }
            }
            else
            {
                int limit = layout.SideDesk ? Mathf.Clamp(Mathf.FloorToInt(entries.rect.height / 55), 1, 7) : 3;
                foreach (var prop in props)
                {
                    if (Seen(prop)) continue;
                    AddEntry(prop.Name, prop.Item.ObjectId, () =>
                    {
                        selectedSearch = prop;
                        report.text = T((venue == "radio" ? "look." : venue + "Look.") + prop.Item.ObjectId);
                        foreach (var entry in entryButtons) entry.image.color = entry.name == prop.Name ? TileSelected : TilePaper;
                    });
                    if (selectedSearch == prop) entryButtons[entryButtons.Count - 1].image.color = TileSelected;
                    if (entryButtons.Count == limit) break;
                }
            }
            order.Clear();
            foreach (var prop in props)
                if (prop.Button.interactable) order.Add(prop.Button);
            if (enterBooth.gameObject.activeSelf) order.Add(enterBooth);
            order.Add(searchTab);
            order.Add(bookTab);
            if (hintButton.interactable) order.Add(hintButton);
            order.AddRange(entryButtons);
        }

        private void AddEntry(string name, string sprite, System.Action action)
        {
            int i = entryButtons.Count;
            var entry = Control(name, entries, TilePaper, action);
            entryButtons.Add(entry);
            bool side = layout.SideDesk;
            int columns = side ? 1 : journal ? 2 : 3;
            float w = layout.Desk.width / columns;
            float h = side ? Mathf.Min(78, Mathf.Max(48, entries.rect.height / (journal ? 4 : 7)))
                : journal ? 48 : 96;
            float gutter = side ? 9 : 4;
            float cardWidth = w - 2 * gutter;
            float cardHeight = h - 4;
            Place((RectTransform)entry.transform, (i % columns) * w + gutter, (i / columns) * h + 3, cardWidth, cardHeight);
            Place(Box("Ledger edge", entry.transform, Rule), 0, cardHeight - 2, cardWidth, 2);
            bool inline = side || journal;
            float size = inline ? Mathf.Min(cardHeight - 10, 46) : 43;
            float x = inline ? 7 : (cardWidth - size) / 2;
            float y = inline ? (cardHeight - size) / 2 : 7;
            if (sprite != null)
            {
                var icon = PropThumbnail(sprite, entry.transform);
                var texture = icon.texture;
                float ratio = texture.width * icon.uvRect.width / (texture.height * icon.uvRect.height);
                float iw = size * Mathf.Min(1, ratio), ih = size / Mathf.Max(1, ratio);
                Place(icon.rectTransform, x + (size - iw) / 2, y + (size - ih) / 2, iw, ih);
            }
            var caption = Label(entry.transform, display, inline ? 17 : 16, journal ? Stamp : Ink, name,
                inline ? TextAlignmentOptions.MidlineLeft : TextAlignmentOptions.Center);
            if (inline) Place(caption.rectTransform, size + 14, 0, cardWidth - size - 20, cardHeight);
            else Place(caption.rectTransform, 4, 51, cardWidth - 8, cardHeight - 54);
        }

        private void Update()
        {
            if (width != Screen.width || height != Screen.height) Reflow();
            if (!reduced) signal.Tick(Time.unscaledTime);
            if (Input.GetMouseButtonDown(0)) keyboard = false;
            var events = EventSystem.current;
            if (events == null) return;
            if (Input.GetKeyDown(KeyCode.Tab))
            {
                var activeOrder = booth.gameObject.activeSelf ? interviewOrder.FindAll(b => b.interactable) : order;
                keyboard = true;
                if (retry.gameObject.activeSelf && !booth.gameObject.activeSelf) events.SetSelectedGameObject(retry.gameObject);
                else if (activeOrder.Count != 0)
                {
                    int idx = activeOrder.FindIndex(b => b != null && b.gameObject == events.currentSelectedGameObject);
                    bool back = Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift);
                    int next = idx < 0 ? (back ? activeOrder.Count - 1 : 0) : (idx + (back ? -1 : 1) + activeOrder.Count) % activeOrder.Count;
                    events.SetSelectedGameObject(activeOrder[next].gameObject);
                    var prop = props.Find(p => p.Button == activeOrder[next]);
                    if (prop != null)
                    {
                        pan.StopMovement();
                        pan.horizontalNormalizedPosition = CameraAt(layout.Hotspot(prop.Item.ObjectId));
                        report.text = prop.Name;
                    }
                }
            }
            var selected = events.currentSelectedGameObject;
            focus.gameObject.SetActive(keyboard && selected != null && selected.activeInHierarchy);
            if (focus.gameObject.activeSelf && selected.transform is RectTransform target)
            {
                var topLeft = panel.InverseTransformPoint(target.TransformPoint(new Vector2(target.rect.xMin, target.rect.yMax)));
                Place(focus, topLeft.x, -topLeft.y, target.rect.width, target.rect.height);
                focus.SetAsLastSibling();
            }
        }
    }
}
