using UnityEngine;
using UnityEngine.UI;

namespace CaseClosed.Investigation
{
    // Ink pools immediately beneath a prop's feet, fading into the painted floor.
    [RequireComponent(typeof(CanvasRenderer))]
    public sealed class ContactShadow : MaskableGraphic
    {
        protected override void OnPopulateMesh(VertexHelper mesh)
        {
            mesh.Clear();
            Rect bounds = rectTransform.rect;
            Vector2 center = bounds.center;
            var ink = new Color32(46, 30, 37, 110);
            mesh.AddVert(center, ink, Vector2.zero);
            const int sides = 24;
            for (int i = 0; i < sides; i++)
            {
                float a = i * 2 * Mathf.PI / sides;
                var edge = new Vector2(Mathf.Cos(a) * bounds.width / 2, Mathf.Sin(a) * bounds.height / 2);
                mesh.AddVert(center + edge * .55f, ink, Vector2.zero);
                mesh.AddVert(center + edge, new Color32(46, 30, 37, 0), Vector2.zero);
            }
            for (int i = 0; i < sides; i++)
            {
                int a = 1 + 2 * i, b = 1 + 2 * ((i + 1) % sides);
                mesh.AddTriangle(0, a, b);
                mesh.AddTriangle(a, a + 1, b);
                mesh.AddTriangle(a + 1, b + 1, b);
            }
        }
    }
}
