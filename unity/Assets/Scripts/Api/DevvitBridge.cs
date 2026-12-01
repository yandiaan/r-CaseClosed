using System;
using System.Text;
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
        [SerializeField] private bool mockCorrectRefute = true;
        [SerializeField] private bool mockNoCredibility;
        [SerializeField] private MockAccusation mockAccusation;
        [SerializeField] private string apiOrigin;
#endif

        public Awaitable<InitResponse> Init() =>
            Send<InitResponse>("init", null, InitMock);

        public Awaitable<InspectResponse> Inspect(InspectRequest body) =>
            Send<InspectResponse>("inspect", body, InspectMock(body.ObjectId));

        public Awaitable<AskResponse> Ask(AskRequest body) =>
            Send<AskResponse>("ask", body, "ask");

        public Awaitable<RefuteResponse> Refute(RefuteRequest body) =>
            Send<RefuteResponse>("refute", body, RefuteMock);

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

            await request.SendWebRequest();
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
        private string RefuteMock => mockNoCredibility ? "error" : mockCorrectRefute ? "refute.correct" : "refute.wrong";
        private string AccuseMock => "accuse." + mockAccusation.ToString().ToLowerInvariant();

        private static string InspectMock(string objectId) =>
            objectId is "obj_trash" or "obj_mug_empty" or "obj_sticky_note" ? "inspect.decoy" : "inspect.evidence";
#else
        private const string InitMock = null;
        private const string RefuteMock = null;
        private const string AccuseMock = null;
        private static string InspectMock(string objectId) => null;
#endif
    }
}
