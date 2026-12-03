using TMPro;
using UnityEngine;
using static CaseClosed.Investigation.StudioGraphics;

namespace CaseClosed.Investigation
{
    // A practical lamp mounted on the window frame. The bars follow a repeating station ident.
    internal sealed class StudioSignal
    {
        private readonly RectTransform plate;
        private readonly RectTransform[] bars = new RectTransform[5];
        private readonly TMP_Text lettering;
        private readonly RectTransform lamp;
        private float unit, nextTick;

        internal void Show(bool visible) => plate.gameObject.SetActive(visible);

        internal StudioSignal(Transform room, TMP_FontAsset type)
        {
            plate = Box("Broadcast lamp", room, Ink);
            lamp = Box("Enamel face", plate, Stamp);
            lettering = Label(lamp, type, 32, Paper, "ON AIR");
            for (int i = 0; i < bars.Length; i++) bars[i] = Box("Level", lamp, Brass);
        }

        internal void Resize(Rect room)
        {
            unit = room.width / 1000;
            Place(plate, room.width * .404f, room.height * .034f, 113 * unit, 33 * unit);
            Place(lamp, 3 * unit, 3 * unit, 107 * unit, 27 * unit);
            Place(lettering.rectTransform, 6 * unit, 0, 64 * unit, 27 * unit);
            nextTick = 0;
            Tick(0);
        }

        internal void Tick(float time)
        {
            if (time < nextTick) return;
            nextTick = time + 1f / 12;
            for (int i = 0; i < bars.Length; i++)
            {
                float phase = time * (3.4f + i * .6f) + i * 1.9f;
                float h = (5 + 9 * Mathf.Abs(Mathf.Sin(phase) * Mathf.Cos(time * 1.9f + i))) * unit;
                Place(bars[i], (72 + 6 * i) * unit, 20 * unit - h, 3 * unit, h);
            }
        }
    }
}
