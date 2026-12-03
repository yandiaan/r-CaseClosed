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
        private readonly bool archive;

        public static bool IsArchivePrint(string id) => ArchivePrints.ContainsKey(id);

        public static Rect ArchiveUv(string id)
        {
            var box = ArchivePrints[id];
            return new Rect(box.x / 1536, 1 - box.yMax / 1024, box.width / 1536, box.height / 1024);
        }

        public const float Header = 56;
        public const float Status = 42;
        public bool SideDesk { get; }
        public float PanelWidth { get; }
        public float ContentHeight { get; }
        public Rect View { get; }
        public Rect Desk { get; }
        public Rect Room { get; }

        public CrimeSceneLayout(float width, float height, bool archive = false)
        {
            this.archive = archive;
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
            if (archive && ArchivePrints.TryGetValue(id, out var crop))
                return new Rect(crop.x * Room.width / 1536, crop.y * Room.height / 1024,
                    crop.width * Room.width / 1536, crop.height * Room.height / 1024);
            var prop = archive && id == "mug" ? new Vector4(.584f, .686f, .038f, 288f / 280) : Props[id];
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
