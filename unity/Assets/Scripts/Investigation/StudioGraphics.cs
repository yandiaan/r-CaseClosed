using TMPro;
using UnityEngine;
using UnityEngine.UI;

namespace CaseClosed.Investigation
{
    internal static class StudioGraphics
    {
        internal static readonly Color Ink = new Color32(34, 40, 40, 255);
        internal static readonly Color ConsoleGreen = new Color32(47, 62, 60, 255);
        internal static readonly Color Paper = new Color32(247, 230, 194, 255);
        internal static readonly Color Brass = new Color32(255, 189, 102, 255);
        internal static readonly Color Rule = new Color32(188, 165, 128, 255);
        internal static readonly Color Stamp = new Color32(135, 57, 43, 255);

        internal static RectTransform Node(string name, Transform parent)
        {
            var rect = new GameObject(name, typeof(RectTransform)).GetComponent<RectTransform>();
            rect.SetParent(parent, false);
            rect.anchorMin = rect.anchorMax = rect.pivot = new Vector2(0, 1);
            return rect;
        }

        internal static void Place(RectTransform rect, float x, float y, float w, float h)
        {
            rect.sizeDelta = new Vector2(w, h);
            rect.anchoredPosition = new Vector2(x, -y);
        }

        internal static void Place(RectTransform rect, Rect area) =>
            Place(rect, area.x, area.y, area.width, area.height);

        internal static RectTransform Box(string name, Transform parent, Color color, bool input = false)
        {
            var rect = Node(name, parent);
            var image = rect.gameObject.AddComponent<Image>();
            image.color = color;
            image.raycastTarget = input;
            return rect;
        }

        internal static RawImage Art(string id, Transform parent)
        {
            var image = Node(id, parent).gameObject.AddComponent<RawImage>();
            image.texture = Resources.Load<Texture2D>("CrimeScene/" + id);
            image.raycastTarget = false;
            return image;
        }

        internal static Button Control(string name, Transform parent, Color color, System.Action action)
        {
            var rect = Box(name, parent, color, true);
            var button = rect.gameObject.AddComponent<Button>();
            button.targetGraphic = rect.GetComponent<Image>();
            // Transparent hotspots still need to participate in UI raycasts.
            button.targetGraphic.canvasRenderer.cullTransparentMesh = false;
            button.navigation = new Navigation { mode = Navigation.Mode.None };
            button.onClick.AddListener(() => action());
            return button;
        }

        internal static TMP_Text Label(Transform parent, TMP_FontAsset font, float size, Color color,
            string value = "", TextAlignmentOptions align = TextAlignmentOptions.MidlineLeft)
        {
            var label = Node("Type", parent).gameObject.AddComponent<TextMeshProUGUI>();
            label.font = font;
            label.richText = false;
            label.raycastTarget = false;
            label.color = color;
            label.enableAutoSizing = true;
            label.fontSizeMin = 12;
            label.fontSizeMax = size;
            label.alignment = align;
            label.text = value;
            return label;
        }

        internal static RectTransform Corners(Transform parent, Color color)
        {
            var frame = Node("Viewfinder", parent);
            for (int i = 0; i < 4; i++)
            {
                var anchor = new Vector2(i % 2, i / 2);
                for (int j = 0; j < 2; j++)
                {
                    var line = Box("Corner", frame, color);
                    line.anchorMin = line.anchorMax = line.pivot = anchor;
                    line.anchoredPosition = Vector2.zero;
                    line.sizeDelta = j == 0 ? new Vector2(13, 3) : new Vector2(3, 13);
                }
            }
            return frame;
        }
    }
}
