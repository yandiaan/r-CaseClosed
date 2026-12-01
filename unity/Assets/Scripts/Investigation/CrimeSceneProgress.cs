using System.Collections.Generic;
using CaseClosed.Api;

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
}
