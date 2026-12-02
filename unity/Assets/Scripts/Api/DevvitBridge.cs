using System;
using System.Text;
using System.Collections.Generic;
using Newtonsoft.Json;
using UnityEngine;
using UnityEngine.Networking;

namespace CaseClosed.Api
{
    public sealed class DevvitBridge : MonoBehaviour
    {
#if UNITY_EDITOR || DEVELOPMENT_BUILD
        private enum MockAccusation { Wrong, Correct, Perfect, Failed }

        [SerializeField] private bool USE_MOCK = true;
        [SerializeField] private bool mockWednesday;
        [SerializeField] private bool mockIndonesian;
        [SerializeField] private bool mockCorrectRefute = true;
        [SerializeField] private bool mockNoCredibility;
        [SerializeField] private MockAccusation mockAccusation;
        [SerializeField] private string apiOrigin;
        private string mockDate;
        private readonly List<string> mockInspected = new();
        private InspectResponse[] mockScene;
        private readonly Dictionary<string, AskResponse> mockInterviews = new();
        private sealed class MockMatch
        {
            [JsonProperty] public string StatementId;
            [JsonProperty] public string EvidenceId;
            [JsonProperty] public PublicStatement Bonus;
        }
        private MockMatch[] mockMatches;
        private readonly List<string> mockRefuted = new();
        private int mockCredibility;
#endif

        public async Awaitable<InitResponse> Init()
        {
            var response = await Send<InitResponse>("init", null, InitMock);
#if UNITY_EDITOR || DEVELOPMENT_BUILD
            if (USE_MOCK && mockDate != response.Case.Date)
            {
                mockDate = response.Case.Date;
                mockInspected.Clear();
                mockScene = null;
                mockInterviews.Clear();
                mockMatches = null;
                mockRefuted.Clear();
                mockCredibility = response.Session.Credibility;
            }
            if (USE_MOCK)
            {
                if (mockIndonesian)
                    response.User.Lang = "id";
                var evidence = new List<PublicEvidence>();
                if (mockScene != null)
                {
                    foreach (var id in mockInspected)
                    {
                        var result = Array.Find(mockScene, entry => entry.ObjectId == id);
                        foreach (var hotspot in response.Case.SceneObjects)
                        {
                            if (hotspot.Id != result.ObjectId)
                                continue;
                            hotspot.Inspected = true;
                            hotspot.FoundEvidenceId = result.Evidence?.Id;
                            break;
                        }
                        if (result.Evidence != null)
                            evidence.Add(result.Evidence);
                    }
                }
                response.Session.Evidence = evidence.ToArray();
                var statements = new List<PublicStatement>();
                foreach (var interview in mockInterviews.Values)
                    statements.AddRange(interview.Statements);
                response.Session.AskedSuspectIds = new List<string>(mockInterviews.Keys).ToArray();
                response.Session.Statements = statements.ToArray();
                response.Session.Credibility = mockCredibility;
                response.Session.RefutedStatementIds = mockRefuted.ToArray();
                response.Session.InspectedObjectIds = mockInspected.ToArray();
            }
#endif
            return response;
        }

        public async Awaitable<InspectResponse> Inspect(InspectRequest body)
        {
#if UNITY_EDITOR || DEVELOPMENT_BUILD
            if (USE_MOCK)
            {
                if (mockDate == null)
                    throw new ApiRequestException("INVALID_ACTION_ORDER", 409, "Open the mock case before inspecting it.");
                if (mockScene == null)
                {
                    var json = await SharedJson.Read("scene-mocks/" + mockDate + ".json");
                    mockScene = json == null ? null : JsonConvert.DeserializeObject<InspectResponse[]>(json);
                    if (mockScene == null)
                        throw new ApiRequestException("MOCK_NOT_FOUND", 0, "Missing generated scene inspections.");
                }
                foreach (var response in mockScene)
                {
                    if (response.ObjectId != body.ObjectId)
                        continue;
                    if (!mockInspected.Contains(body.ObjectId))
                    {
                        mockInspected.Add(body.ObjectId);
                        return response;
                    }
                    return new InspectResponse
                    {
                        V = response.V,
                        ObjectId = response.ObjectId,
                        Evidence = response.Evidence,
                        Text = response.Text,
                        AlreadyInspected = true
                    };
                }
                throw new ApiRequestException("NOT_FOUND", 404, "Unknown mock hotspot.");
            }
#endif
            return await Send<InspectResponse>("inspect", body, null);
        }

        public async Awaitable<AskResponse> Ask(AskRequest body)
        {
#if UNITY_EDITOR || DEVELOPMENT_BUILD
            if (USE_MOCK)
            {
                if (mockDate == null)
                    throw new ApiRequestException("INVALID_ACTION_ORDER", 409, "Open the mock case before interviewing.");
                if (mockInterviews.TryGetValue(body.SuspectId, out var interview))
                    return interview;
                var json = await SharedJson.Read("scene-mocks/interviews-" + mockDate + ".json");
                var results = json == null ? null : JsonConvert.DeserializeObject<AskResponse[]>(json);
                if (results == null)
                    throw new ApiRequestException("MOCK_NOT_FOUND", 0, "Missing generated interviews.");
                interview = Array.Find(results, result => result.SuspectId == body.SuspectId);
                if (interview == null)
                    throw new ApiRequestException("NOT_FOUND", 404, "Unknown mock suspect.");
                mockInterviews[body.SuspectId] = interview;
                return interview;
            }
#endif
            return await Send<AskResponse>("ask", body, null);
        }

        public async Awaitable<RefuteResponse> Refute(RefuteRequest body)
        {
#if UNITY_EDITOR || DEVELOPMENT_BUILD
            if (USE_MOCK)
            {
                if (mockNoCredibility || mockCredibility <= 0)
                    throw new ApiRequestException("NO_CREDIBILITY", 409, "No credibility remaining.");
                AskResponse interview = null;
                PublicStatement statement = null;
                foreach (var heard in mockInterviews.Values)
                {
                    statement = Array.Find(heard.Statements, entry => entry.Id == body.StatementId);
                    if (statement == null) continue;
                    interview = heard;
                    break;
                }
                if (statement == null || mockScene == null || !Array.Exists(mockScene, entry =>
                    entry.Evidence?.Id == body.EvidenceId && mockInspected.Contains(entry.ObjectId)))
                    throw new ApiRequestException("INVALID_ACTION_ORDER", 409, "Hear the statement and find the evidence first.");
                if (mockRefuted.Contains(statement.Id))
                    throw new ApiRequestException("ALREADY_REFUTED", 409, "This statement has already been challenged.");
                if (mockMatches == null)
                {
                    var json = await SharedJson.Read("scene-mocks/matches-" + mockDate + ".json");
                    mockMatches = json == null ? null : JsonConvert.DeserializeObject<MockMatch[]>(json);
                    if (mockMatches == null)
                        throw new ApiRequestException("MOCK_NOT_FOUND", 0, "Missing generated evidence matches.");
                }
                var match = mockCorrectRefute ? Array.Find(mockMatches, row =>
                    row.StatementId == body.StatementId && row.EvidenceId == body.EvidenceId) : null;
                if (match == null) mockCredibility--;
                else
                {
                    statement.Refuted = true;
                    mockRefuted.Add(statement.Id);
                    if (match.Bonus != null)
                    {
                        var heard = new List<PublicStatement>(interview.Statements) { match.Bonus };
                        interview.Statements = heard.ToArray();
                    }
                }
                return new RefuteResponse
                {
                    V = 1, Correct = match != null, Credibility = mockCredibility,
                    NewStatement = match?.Bonus,
                    Feedback = new LocText { Key = match == null ? "case.refute.wrong" : "case.refute.correct" }
                };
            }
#endif
            return await Send<RefuteResponse>("refute", body, null);
        }

        public Awaitable<AccuseResponse> Accuse(AccuseRequest body) =>
            Send<AccuseResponse>("accuse", body, AccuseMock);

        public Awaitable<SettingsResponse> Settings(SettingsRequest body) =>
            Send<SettingsResponse>("settings", body, "settings");

        public Awaitable<ShareResponse> Share() =>
            Send<ShareResponse>("share", new ShareRequest(), "share");

        public Awaitable<LeaderboardResponse> Leaderboard(LeaderboardQuery query)
        {
            if (query.Scope != "day" && query.Scope != "week")
                throw new ArgumentOutOfRangeException(nameof(query), "Leaderboard scope must be day or week.");
            return Send<LeaderboardResponse>("leaderboard?scope=" + query.Scope, null, "leaderboard");
        }

        private async Awaitable<T> Send<T>(string route, object body, string fixture) where T : ApiResponse
        {
#if UNITY_EDITOR || DEVELOPMENT_BUILD
            if (USE_MOCK)
            {
                var json = await SharedJson.Read("mocks/" + fixture + ".json");
                if (json == null)
                    throw new ApiRequestException("MOCK_NOT_FOUND", 0, $"Missing mock fixture {fixture}.");
                return ApiJson.Decode<T>(json, fixture == "error" ? 409 : 200);
            }
#endif

            using var request = new UnityWebRequest(Endpoint(route),
                body == null ? UnityWebRequest.kHttpVerbGET : UnityWebRequest.kHttpVerbPOST);
            request.downloadHandler = new DownloadHandlerBuffer();
            request.SetRequestHeader("Accept", "application/json");
            request.timeout = 15;
            if (body != null)
            {
                request.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(ApiJson.Encode(body)));
                request.SetRequestHeader("Content-Type", "application/json");
            }

            try { await request.SendWebRequest(); }
            catch (Exception) when (request.result == UnityWebRequest.Result.ProtocolError)
            {
                // Decode the API error body below, including expired and closed cases.
            }
            if (request.result is UnityWebRequest.Result.ConnectionError or UnityWebRequest.Result.DataProcessingError)
                throw new ApiRequestException("NETWORK_ERROR", request.responseCode, request.error);

            return ApiJson.Decode<T>(request.downloadHandler.text, request.responseCode);
        }

        private string Endpoint(string route)
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            string origin = Application.absoluteURL;
#elif UNITY_EDITOR || DEVELOPMENT_BUILD
            string origin = apiOrigin;
#else
            string origin = Application.absoluteURL;
#endif
            if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri) ||
                (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp))
                throw new ApiRequestException("API_ORIGIN_UNAVAILABLE", 0, "A Devvit HTTP origin is required.");

            return new Uri(uri, "/api/" + route).AbsoluteUri;
        }

#if UNITY_EDITOR || DEVELOPMENT_BUILD
        private string InitMock => mockWednesday ? "init.wed" : "init";
        private string AccuseMock => "accuse." + mockAccusation.ToString().ToLowerInvariant();

#else
        private const string InitMock = null;
        private const string AccuseMock = null;
#endif
    }
}
