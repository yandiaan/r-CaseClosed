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
        private TMP_Text searchText, bookText, hintText, empty;
        private RectTransform entries, underline, lens;
        private readonly List<Button> entryButtons = new();
        private readonly List<Button> order = new();
        private bool keyboard;

        private void BuildDesk()
        {
            searchTab = Control("Search list", desk, ConsoleGreen, () => SwitchSheet(false));
            searchText = Label(searchTab.transform, display, 18, Paper);
            bookTab = Control("Evidence log", desk, ConsoleGreen, () => SwitchSheet(true));
            bookText = Label(bookTab.transform, display, 18, Paper);
            for (int i = 0; i < 3; i++)
            {
                Place(Box("Check box", searchTab.transform, Brass), 8, 15 + 6 * i, 3, 3);
                Place(Box("List line", searchTab.transform, Paper), 13, 16 + 6 * i, 8, 1);
            }
            Place(Box("Notebook cover", bookTab.transform, Brass), 8, 14, 12, 16);
            Place(Box("Notebook spine", bookTab.transform, ConsoleGreen), 10, 14, 2, 16);
            Place(Box("Notebook label", bookTab.transform, Ink), 14, 18, 4, 2);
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
            float tab = (width - 82) / 2;
            Place((RectTransform)searchTab.transform, 0, 0, tab, 44);
            Place((RectTransform)bookTab.transform, tab, 0, tab, 44);
            Place(searchText.rectTransform, 26, 0, tab - 28, 42);
            Place(bookText.rectTransform, 26, 0, tab - 28, 42);
            Place((RectTransform)hintButton.transform, 2 * tab, 0, 82, 44);
            Place(lens, 5, 9, 24, 27);
            Place(hintText.rectTransform, 32, 0, 47, 44);
            Place(entries, 0, 44, width, layout.Desk.height - 44);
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
            bookText.text = T("book") + "  " + progress.Evidence.Count;
            hintText.text = T("lens");
            hintButton.interactable = left != 0 && !closed;
            float tab = ((RectTransform)searchTab.transform).rect.width;
            Place(underline, journal ? tab : 0, 41, tab, 3);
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
                        report.text = T("look." + prop.Item.ObjectId);
                        foreach (var entry in entryButtons) entry.image.color = entry.name == prop.Name ? Brass : Paper;
                    });
                    if (selectedSearch == prop) entryButtons[entryButtons.Count - 1].image.color = Brass;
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
            var entry = Control(name, entries, Paper, action);
            entryButtons.Add(entry);
            bool side = layout.SideDesk;
            int columns = side ? 1 : journal ? 2 : 3;
            float w = layout.Desk.width / columns;
            float h = side ? Mathf.Min(78, Mathf.Max(44, entries.rect.height / (journal ? 4 : 7)))
                : journal ? 47 : 96;
            Place((RectTransform)entry.transform, (i % columns) * w, (i / columns) * h, w, h);
            Place(Box("Ledger rule", entry.transform, Rule), side ? 12 : 4, h - 1, w - (side ? 24 : 8), 1);
            bool inline = side || journal;
            float size = inline ? Mathf.Min(h - 12, 50) : 45;
            float x = inline ? 9 : (w - size) / 2;
            float y = inline ? (h - size) / 2 : 8;
            if (sprite != null)
            {
                var icon = Art(sprite, entry.transform);
                var texture = icon.texture;
                float ratio = (float)texture.width / texture.height;
                float iw = size * Mathf.Min(1, ratio), ih = size / Mathf.Max(1, ratio);
                Place(icon.rectTransform, x + (size - iw) / 2, y + (size - ih) / 2, iw, ih);
            }
            var caption = Label(entry.transform, side ? display : body, side ? 20 : 15, journal ? Stamp : Ink, name,
                inline ? TextAlignmentOptions.MidlineLeft : TextAlignmentOptions.Center);
            if (inline) Place(caption.rectTransform, size + 17, 0, w - size - 23, h);
            else Place(caption.rectTransform, 4, 52, w - 8, 36);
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
