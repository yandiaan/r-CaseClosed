using CaseClosed.Api;
using UnityEngine;
using UnityEngine.UI;

namespace CaseClosed.Investigation
{
    // Layered, tintable cut-paper portraits in a 160×184 coordinate space.
    [RequireComponent(typeof(CanvasRenderer))]
    internal sealed class SuspectAvatar : MaskableGraphic
    {
        private SuspectLook look;
        private bool detective;
        private static readonly SuspectLook DetectiveLook = new()
        {
            Skin = "#c48963", Hair = "#2f202d", Shirt = "#526753", Style = 0
        };
        private static readonly Color Ink = new Color32(42, 30, 37, 255);
        private static readonly Color Cream = new Color32(243, 218, 166, 255);
        private static readonly Color Copper = new Color32(183, 116, 78, 255);

        internal void SetLook(SuspectLook value)
        {
            look = value;
            raycastTarget = false;
            SetVerticesDirty();
        }

        internal void SetDetective()
        {
            detective = true;
            SetLook(DetectiveLook);
        }

        protected override void OnPopulateMesh(VertexHelper mesh)
        {
            mesh.Clear();
            if (look == null) return;
            var skin = Parse(look.Skin, Copper);
            var hair = Parse(look.Hair, Ink);
            var fabric = Parse(look.Shirt, StudioGraphics.ConsoleGreen);
            var shade = Color.Lerp(skin, Ink, .28f);

            Oval(mesh, new(79, 87), new(62, 75), Copper);
            Poly(mesh, Ink, new(8, 184), new(27, 142), new(59, 125), new(102, 124), new(138, 142), new(155, 184));
            Poly(mesh, fabric, new(13, 184), new(31, 146), new(62, 129), new(100, 129), new(134, 146), new(151, 184));
            Poly(mesh, shade, new(62, 107), new(99, 108), new(101, 139), new(82, 153), new(61, 139));
            Poly(mesh, Color.Lerp(fabric, Cream, .34f), new(34, 147), new(59, 129), new(79, 151), new(55, 157));
            Poly(mesh, Color.Lerp(fabric, Ink, .3f), new(100, 129), new(132, 146), new(105, 157), new(82, 151));
            Oval(mesh, new(81, 71), new(48, 52), Ink);
            Oval(mesh, new(81, 72), new(45, 49), hair);
            Oval(mesh, new(44, 90), new(9, 14), shade);
            Oval(mesh, new(118, 90), new(9, 14), skin);
            Poly(mesh, Ink, new(42, 55), new(81, 35), new(120, 55), new(123, 93), new(111, 120), new(85, 135), new(61, 125), new(46, 105));
            Poly(mesh, skin, new(46, 56), new(81, 39), new(116, 57), new(119, 95), new(107, 117), new(84, 131), new(61, 120), new(49, 103));
            Poly(mesh, shade, new(89, 47), new(116, 57), new(119, 95), new(107, 117), new(84, 130), new(96, 111), new(100, 85));
            DrawHair(mesh, hair);
            Poly(mesh, hair, new(52, 76), new(71, 72), new(76, 76), new(56, 81));
            Poly(mesh, hair, new(91, 73), new(108, 75), new(113, 81), new(92, 77));
            Oval(mesh, new(65, 87), new(9, 3), Cream);
            Oval(mesh, new(101, 87), new(8, 3), Cream);
            Oval(mesh, new(67, 87), new(3, 4), Ink);
            Oval(mesh, new(102, 87), new(3, 4), Ink);
            Poly(mesh, shade, new(84, 83), new(89, 103), new(78, 103));
            Poly(mesh, Ink, new(72, 111), new(95, 111), new(87, 115), new(77, 114));

            if (detective)
            {
                DrawDetectiveDetails(mesh);
                return;
            }
            if (look.Acc == 1)
            {
                Frame(mesh, 52);
                Frame(mesh, 88);
                Line(mesh, new(79, 86), new(88, 86), 2);
            }
            if (look.Acc == 2)
            {
                Oval(mesh, new(119, 105), new(5, 7), Cream);
                Line(mesh, new(130, 148), new(130, 167), 2);
                Oval(mesh, new(130, 171), new(5, 4), Cream);
            }
        }

        private void DrawDetectiveDetails(VertexHelper mesh)
        {
            Color brass = new Color32(246, 192, 107, 255);
            Color felt = new Color32(78, 69, 66, 255);
            Color band = new Color32(119, 56, 62, 255);

            // A low felt crown and brim stay recognizable at chat-avatar size.
            Poly(mesh, Ink, new(23, 53), new(40, 45), new(51, 18), new(75, 12),
                new(110, 18), new(123, 42), new(142, 49), new(139, 59), new(86, 66), new(27, 61));
            Poly(mesh, felt, new(43, 47), new(55, 21), new(76, 16), new(106, 22), new(118, 45));
            Poly(mesh, band, new(46, 40), new(115, 36), new(119, 46), new(42, 51));
            Poly(mesh, felt, new(27, 53), new(123, 46), new(137, 51), new(128, 56), new(75, 61), new(29, 58));

            // Brass monocle over the nearer eye, with the chain clipped to the coat.
            Vector2 center = new(65, 86);
            const int steps = 16;
            for (int i = 0; i < steps; i++)
            {
                float a = 2 * Mathf.PI * i / steps;
                float b = 2 * Mathf.PI * (i + 1) / steps;
                Vector2 from = new(Mathf.Cos(a), Mathf.Sin(a));
                Vector2 to = new(Mathf.Cos(b), Mathf.Sin(b));
                Poly(mesh, brass, center + from * 17, center + to * 17,
                    center + to * 13, center + from * 13);
            }
            Line(mesh, new(52, 97), new(48, 117), 3, brass);
            Line(mesh, new(48, 117), new(50, 139), 3, brass);
            Line(mesh, new(50, 139), new(61, 151), 3, brass);
            Oval(mesh, new(61, 151), new(5, 5), brass);
        }

        private void DrawHair(VertexHelper m, Color hair)
        {
            switch (look.Style)
            {
                case 1:
                    Poly(m, hair, new(35, 68), new(35, 32), new(61, 18), new(106, 20), new(125, 45),
                        new(119, 72), new(97, 54), new(61, 46));
                    break;
                case 2:
                    for (int i = 0; i < 6; i++)
                        Oval(m, new(40 + 16 * i, 52 - 15 * Mathf.Sin(i * Mathf.PI / 5)), new(15, 20), hair);
                    break;
                case 3:
                    Poly(m, hair, new(34, 40), new(68, 21), new(114, 35), new(124, 63), new(93, 60), new(65, 47), new(39, 85));
                    Oval(m, new(122, 81), new(10, 40), hair);
                    break;
                default:
                    Poly(m, hair, new(36, 55), new(48, 30), new(72, 22), new(108, 28), new(124, 56), new(121, 75), new(103, 52), new(68, 56), new(43, 74));
                    break;
            }
            Line(m, new(54, 41), new(74, 34), 2, Color.Lerp(hair, Cream, .34f));
            Line(m, new(77, 33), new(96, 35), 2, Color.Lerp(hair, Cream, .26f));
        }

        private void Frame(VertexHelper m, float x)
        {
            Line(m, new(x, 80), new(x + 27, 80), 2);
            Line(m, new(x, 94), new(x + 27, 94), 2);
            Line(m, new(x, 80), new(x, 94), 2);
            Line(m, new(x + 27, 80), new(x + 27, 94), 2);
        }

        private void Line(VertexHelper m, Vector2 a, Vector2 b, float weight, Color? color = null)
        {
            var delta = (b - a).normalized;
            var normal = new Vector2(-delta.y, delta.x) * (weight / 2);
            Poly(m, color ?? Ink, a + normal, b + normal, b - normal, a - normal);
        }

        private void Oval(VertexHelper mesh, Vector2 center, Vector2 radius, Color color)
        {
            var points = new Vector2[24];
            for (int i = 0; i < points.Length; i++)
            {
                float angle = i * Mathf.PI * 2 / points.Length;
                points[i] = center + Vector2.Scale(new(Mathf.Cos(angle), Mathf.Sin(angle)), radius);
            }
            Poly(mesh, color, points);
        }

        private void Poly(VertexHelper mesh, Color color, params Vector2[] points)
        {
            int start = mesh.currentVertCount;
            var rect = rectTransform.rect;
            float scale = Mathf.Min(rect.width / 160, rect.height / 184);
            var origin = rect.center + new Vector2(-80, 92) * scale;
            foreach (var p in points)
                mesh.AddVert(origin + new Vector2(p.x, -p.y) * scale, color, Vector2.zero);
            for (int i = 1; i < points.Length - 1; i++) mesh.AddTriangle(start, start + i, start + i + 1);
        }

        private static Color Parse(string hex, Color fallback) =>
            ColorUtility.TryParseHtmlString(hex, out var color) ? color : fallback;
    }
}
