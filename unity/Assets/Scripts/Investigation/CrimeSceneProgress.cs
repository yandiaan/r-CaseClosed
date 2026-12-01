using System.Collections.Generic;
using CaseClosed.Api;
using UnityEngine;

namespace CaseClosed.Investigation
{
    public sealed class CrimeSceneProgress
    {
        private readonly HashSet<string> inspected = new();
        private readonly HashSet<string> evidenceIds = new();
        private readonly List<PublicEvidence> evidence = new();

        public IReadOnlyList<PublicEvidence> Evidence => evidence;

        public CrimeSceneProgress(SessionState session)
        {
            inspected.UnionWith(session.InspectedObjectIds);
            foreach (var item in session.Evidence)
                Remember(item);
        }

        public bool WasInspected(string id) => inspected.Contains(id);
        public bool FoundEvidenceAt(string id) => evidence.Exists(item => item.ObjectId == id);

        public bool Apply(InspectResponse result)
        {
            inspected.Add(result.ObjectId);
            return Remember(result.Evidence);
        }

        private bool Remember(PublicEvidence item)
        {
            if (item == null || !evidenceIds.Add(item.Id))
                return false;
            evidence.Add(item);
            return true;
        }
    }

    public readonly struct CrimeSceneLayout
    {
        private static readonly IReadOnlyDictionary<string, Vector2> Positions = new Dictionary<string, Vector2>
        {
            ["drawer"] = new(.81f, .57f), ["plant"] = new(.89f, .34f),
            ["laptop"] = new(.69f, .36f), ["trash"] = new(.86f, .785f),
            ["mug"] = new(.62f, .53f), ["monitor"] = new(.14f, .44f),
            ["chair"] = new(.28f, .86f)
        };

        public const float Target = 44f;
        public const float Header = 64f;
        public const float Report = 52f;
        public const float Tray = 120f;

        public float PanelWidth { get; }
        public float ContentHeight { get; }
        public Rect Room { get; }

        public CrimeSceneLayout(float width, float height)
        {
            PanelWidth = Mathf.Min(width, 470f);
            float roomWidth = Mathf.Min(PanelWidth - 24f, (Mathf.Max(height, 570f) - Header - Report - Tray - 10f) * .8f);
            float roomHeight = roomWidth / .8f;
            Room = new Rect((PanelWidth - roomWidth) / 2f, Header, roomWidth, roomHeight);
            ContentHeight = Header + roomHeight + Report + Tray;
        }

        public Rect Hotspot(string objectId)
        {
            var position = Positions[objectId];
            return new Rect(Room.x + Room.width * position.x - Target / 2f,
                Room.y + Room.height * position.y - Target / 2f, Target, Target);
        }

        public static bool HasHotspot(string objectId) => Positions.ContainsKey(objectId);
    }
}
