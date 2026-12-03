using System.Collections.Generic;
using UnityEngine;

namespace CaseClosed.Investigation
{
    public readonly struct CrimeSceneLayout
    {
        // Each anchor is the point where the illustrated prop meets the counter or floor.
        private static readonly IReadOnlyDictionary<string, Vector4> Props = new Dictionary<string, Vector4>
        {
            ["monitor"] = new(.135f, .575f, .121f, 269f / 288),
            ["mug"]     = new(.361f, .566f, .046f, 288f / 280),
            ["laptop"]  = new(.793f, .572f, .111f, 272f / 288),
            ["plant"]   = new(.936f, .556f, .097f, 253f / 288),
            ["drawer"]  = new(.174f, .853f, .119f, 211f / 288),
            ["chair"]   = new(.51f, .939f, .157f, 193f / 288),
            ["trash"]   = new(.81f, .818f, .072f, 230f / 288)
        };

        // Bounds of objects painted into the 1536 × 1024 archive backdrop.
        private static readonly IReadOnlyDictionary<string, Rect> ArchivePrints = new Dictionary<string, Rect>
        {
            ["plant"] = new(51, 283, 143, 91),
            ["trash"] = new(127, 405, 71, 152),
            ["chair"] = new(4, 626, 172, 108),
            ["drawer"] = new(953, 474, 154, 108),
            ["monitor"] = new(936, 674, 219, 81),
            ["laptop"] = new(1165, 622, 103, 124)
        };
        private static readonly IReadOnlyDictionary<string, Rect> RailPrints = new Dictionary<string, Rect>
        {
            ["chair"] = new(155, 540, 336, 351),
            ["mug"] = new(804, 442, 95, 76),
            ["monitor"] = new(926, 460, 192, 60),
            ["laptop"] = new(1149, 409, 116, 100),
            ["drawer"] = new(950, 343, 143, 82),
            ["plant"] = new(548, 298, 79, 121),
            ["trash"] = new(595, 778, 145, 240)
        };

        private static readonly IReadOnlyDictionary<string, Rect> CinemaPrints = new Dictionary<string, Rect>
        {
            ["chair"] = new(82, 698, 230, 136),
            ["mug"] = new(899, 291, 83, 78),
            ["monitor"] = new(993, 331, 227, 101),
            ["laptop"] = new(1235, 342, 147, 105),
            ["drawer"] = new(1293, 656, 199, 163),
            ["plant"] = new(1157, 48, 171, 232),
            ["trash"] = new(375, 494, 301, 195)
        };

        private readonly string venue;
        private readonly IReadOnlyDictionary<string, Rect> prints;

        private static IReadOnlyDictionary<string, Rect> Prints(string venue) => venue switch
        {
            "archive" => ArchivePrints,
            "rail" => RailPrints,
            "cinema" => CinemaPrints,
            _ => null
        };

        public static bool TryGetPrintUv(string venue, string id, out Rect uv)
        {
            var prints = Prints(venue);
            uv = default;
            if (prints == null || !prints.TryGetValue(id, out var box)) return false;
            uv = new Rect(box.x / 1536, 1 - box.yMax / 1024, box.width / 1536, box.height / 1024);
            return true;
        }

        public const float Header = 56;
        public const float Status = 42;
        public bool SideDesk { get; }
        public float PanelWidth { get; }
        public float ContentHeight { get; }
        public Rect View { get; }
        public Rect Desk { get; }
        public Rect Room { get; }

        public CrimeSceneLayout(float width, float height, string venue = "radio")
        {
            this.venue = venue;
            prints = Prints(venue);
            SideDesk = width >= 480 && width > height * 1.18f;
            float roomHeight = Mathf.Max(100, height - Header - Status - (SideDesk ? 0 : 142));
            float deskWidth = Mathf.Clamp(width * .28f, 246, 360);
            float viewWidth = SideDesk ? Mathf.Min(width - deskWidth, roomHeight * 1.5f) : width;
            PanelWidth = SideDesk ? viewWidth + deskWidth : width;
            ContentHeight = height;
            View = new Rect(0, Header, viewWidth, roomHeight);
            Desk = SideDesk ? new Rect(viewWidth, Header, deskWidth, height - Header)
                : new Rect(0, View.yMax + Status, width, height - View.yMax - Status);
            // Fill portrait height and let the player pan. In a short landscape window
            // keep the whole floor visible by capping the scene width above.
            float worldWidth = Mathf.Max(viewWidth, roomHeight * 1.5f);
            Room = new Rect(0, 0, worldWidth, worldWidth / 1.5f);
        }

        public static bool HasHotspot(string id) => Props.ContainsKey(id);

        public Rect Art(string id)
        {
            if (prints != null && prints.TryGetValue(id, out var crop))
                return new Rect(crop.x * Room.width / 1536, crop.y * Room.height / 1024,
                    crop.width * Room.width / 1536, crop.height * Room.height / 1024);
            var prop = venue == "archive" && id == "mug" ? new Vector4(.584f, .686f, .038f, 288f / 280) : Props[id];
            float w = Room.width * prop.z, h = w / prop.w;
            return new Rect(Room.width * prop.x - w / 2, Room.height * prop.y - h, w, h);
        }

        public Rect Hotspot(string id)
        {
            var art = Art(id);
            var size = Vector2.Max(art.size, new Vector2(44, 44));
            return new Rect(art.center - size / 2, size);
        }
    }
}
