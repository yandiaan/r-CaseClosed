using System;
using System.IO;
using CaseClosed.Api;
using CaseClosed.Localization;
using NUnit.Framework;
using UnityEngine;

namespace CaseClosed.Tests
{
    public sealed class ApiContractTests
    {
        [TestCase("init", typeof(InitResponse))]
        [TestCase("init.wed", typeof(InitResponse))]
        [TestCase("inspect.evidence", typeof(InspectResponse))]
        [TestCase("inspect.decoy", typeof(InspectResponse))]
        [TestCase("ask", typeof(AskResponse))]
        [TestCase("refute.correct", typeof(RefuteResponse))]
        [TestCase("refute.wrong", typeof(RefuteResponse))]
        [TestCase("accuse.wrong", typeof(AccuseResponse))]
        [TestCase("accuse.correct", typeof(AccuseResponse))]
        [TestCase("accuse.perfect", typeof(AccuseResponse))]
        [TestCase("accuse.failed", typeof(AccuseResponse))]
        [TestCase("settings", typeof(SettingsResponse))]
        [TestCase("share", typeof(ShareResponse))]
        [TestCase("leaderboard", typeof(LeaderboardResponse))]
        public void ParsesOfficialFixture(string name, Type type)
        {
            Assert.That(ApiJson.Decode(ReadFixture(name), 200, type).V, Is.EqualTo(1));
        }

        [Test]
        public void ParsesOfficialErrorAndKeepsItsStatus()
        {
            var error = Assert.Throws<ApiRequestException>(
                () => ApiJson.Decode<RefuteResponse>(ReadFixture("error"), 409));
            Assert.That(error.Code, Is.EqualTo("NO_CREDIBILITY"));
            Assert.That(error.StatusCode, Is.EqualTo(409));
        }

        [Test]
        public void PreservesNullsAndLargeTimestamp()
        {
            Assert.That(ApiJson.Decode<InspectResponse>(ReadFixture("inspect.decoy")).Evidence, Is.Null);
            Assert.That(ApiJson.Decode<AccuseResponse>(ReadFixture("accuse.wrong")).Result, Is.Null);
            var init = ApiJson.Decode<InitResponse>(ReadFixture("init.wed"));
            Assert.That(init.Session.StartedAt, Is.GreaterThan(int.MaxValue));
            Assert.That(init.Case.Twist.CulpritCount, Is.EqualTo(2));
            Assert.That(ApiJson.Encode(new SettingsRequest()), Is.EqualTo("{\"lang\":null,\"flairOptIn\":null}"));
        }

        [Test]
        public void AcceptsAddedFieldsButRejectsMissingFieldsAndUnsupportedVersions()
        {
            var init = ReadFixture("init").Insert(1, "\"future\":true,");
            Assert.That(ApiJson.Decode<InitResponse>(init).Case.SceneObjects, Has.Length.EqualTo(7));
            Assert.That(Assert.Throws<ApiRequestException>(() => ApiJson.Decode<InitResponse>("{\"v\":1}")).Code,
                Is.EqualTo("INVALID_RESPONSE"));
            Assert.That(Assert.Throws<ApiRequestException>(() => ApiJson.Decode<InitResponse>("{\"v\":2}")).Code,
                Is.EqualTo("UNSUPPORTED_VERSION"));
        }

        [Test]
        public void RendersLocalizedTextWithEnglishFallbackAndOnePassSubstitution()
        {
            var table = new StringTable("id");
            table.Add("en", "{\"case\":{\"found\":\"Found {count}: {name}\"},\"ui.title\":\"Crime scene\"}");
            table.Add("id", "{\"ui.title\":\"Tempat kejadian\"}");
            var text = ApiJson.Decode<InspectResponse>(ReadFixture("inspect.decoy")).Text;
            text.Key = "case.found";
            text.Params = new System.Collections.Generic.Dictionary<string, object>
                { { "count", 1.5 }, { "name", "{count}" } };

            Assert.That(table.T("ui.title"), Is.EqualTo("Tempat kejadian"));
            Assert.That(table.T(text), Is.EqualTo("Found 1.5: {count}"));
            Assert.That(table.T("case.missing"), Is.EqualTo("[case.missing]"));
        }

        [Test]
        public void BridgeReadsMockFixturesWithoutNetwork()
        {
            var host = new GameObject("Mock bridge");
            try
            {
                var bridge = host.AddComponent<DevvitBridge>();
                var init = bridge.Init().GetAwaiter().GetResult();
                var decoy = bridge.Inspect(new InspectRequest { ObjectId = "obj_drawer" }).GetAwaiter().GetResult();
                Assert.That(init.Case.SceneObjects, Has.Length.EqualTo(7));
                Assert.That(decoy.Evidence, Is.Null);
                foreach (var suspect in init.Case.Suspects)
                {
                    var interview = bridge.Ask(new AskRequest { SuspectId = suspect.Id }).GetAwaiter().GetResult();
                    Assert.That(interview.SuspectId, Is.EqualTo(suspect.Id));
                    Assert.That(interview.Statements, Has.Length.EqualTo(2));
                    Assert.That(interview.Statements, Has.All.Matches<PublicStatement>(s => s.SuspectId == suspect.Id));
                }
                bridge.Ask(new AskRequest { SuspectId = init.Case.Suspects[0].Id }).GetAwaiter().GetResult();
                var restored = bridge.Init().GetAwaiter().GetResult();
                Assert.That(restored.Session.AskedSuspectIds, Has.Length.EqualTo(init.Case.Suspects.Length));
                Assert.That(restored.Session.Statements, Has.Length.EqualTo(init.Case.Suspects.Length * 2));
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(host);
            }
        }

        private static string ReadFixture(string name) =>
            File.ReadAllText(Path.Combine(Application.dataPath, "..", "..", "src", "shared", "mocks", name + ".json"));
    }
}
