using CaseClosed.Api;
using CaseClosed.Investigation;
using NUnit.Framework;

namespace CaseClosed.Tests
{
    public sealed class CrimeSceneProgressTests
    {
        [Test]
        public void RestoresEvidenceAndOnlyAddsEachClueOnce()
        {
            var clue = new PublicEvidence { Id = "ev_1" };
            var state = new CrimeSceneProgress(new SessionState
            {
                InspectedObjectIds = new[] { "obj_mug" },
                Evidence = new[] { clue },
            });
            Assert.That(state.WasInspected("obj_mug"), Is.True);
            Assert.That(state.Apply(new InspectResponse { ObjectId = "obj_mug", Evidence = clue }), Is.False);
            Assert.That(state.Apply(new InspectResponse { ObjectId = "obj_drawer" }), Is.False);
            Assert.That(state.WasInspected("obj_drawer"), Is.True);
            Assert.That(state.Apply(new InspectResponse { ObjectId = "obj_chair", Evidence = new() { Id = "ev_2" } }), Is.True);
            Assert.That(state.Evidence, Has.Count.EqualTo(2));
        }

        [TestCase(360, 640)]
        [TestCase(390, 844)]
        [TestCase(667, 375)]
        [TestCase(1280, 600)]
        public void HotspotTargetsFitAndRemainDistinct(int width, int height)
        {
            var layout = new CrimeSceneLayout(width, height);
            Assert.That(layout.Room.height, Is.LessThanOrEqualTo(layout.View.height + 1));
            Assert.That(layout.PanelWidth, Is.LessThanOrEqualTo(width));
            Assert.That(layout.ContentHeight, Is.LessThanOrEqualTo(height));
            var targets = new[] { "drawer", "plant", "laptop", "trash", "mug", "monitor", "chair" };
            for (var i = 0; i < targets.Length; i++)
            {
                var target = layout.Hotspot(targets[i]);
                Assert.That(target.width, Is.GreaterThanOrEqualTo(44));
                Assert.That(target.height, Is.GreaterThanOrEqualTo(44));
                Assert.That(layout.Room.Contains(target.min) && layout.Room.Contains(target.max), Is.True);
                for (var j = 0; j < i; j++)
                    Assert.That(target.Overlaps(layout.Hotspot(targets[j])), Is.False, targets[i] + " overlaps " + targets[j]);
            }
        }
    }
}
