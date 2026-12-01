using System;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CaseClosed.Api
{
    public sealed class ApiRequestException : Exception
    {
        public string Code { get; }
        public long StatusCode { get; }

        public ApiRequestException(string code, long statusCode, string message, Exception inner = null)
            : base(message, inner)
        {
            Code = code;
            StatusCode = statusCode;
        }
    }

    public static class ApiJson
    {
        private static readonly JsonSerializerSettings Settings = new()
        {
            DateParseHandling = DateParseHandling.None,
            MissingMemberHandling = MissingMemberHandling.Ignore,
            NullValueHandling = NullValueHandling.Include
        };

        public static string Encode(object body) => JsonConvert.SerializeObject(body, Settings);

        public static T Decode<T>(string json, long statusCode = 200) where T : ApiResponse =>
            (T)Decode(json, statusCode, typeof(T));

        public static ApiResponse Decode(string json, long statusCode, Type type)
        {
            bool success = statusCode >= 200 && statusCode < 300;
            try
            {
                var envelope = JsonConvert.DeserializeObject<JObject>(json ?? "", Settings);
                var version = envelope?["v"];
                if (version?.Type != JTokenType.Integer)
                    throw new JsonSerializationException("Missing API contract version.");
                if (version.ToString() != "1")
                    throw new ApiRequestException("UNSUPPORTED_VERSION", statusCode, "Expected API contract v1.");

                var serializer = JsonSerializer.Create(Settings);
                if (!success || envelope["error"] != null)
                {
                    var error = envelope.ToObject<ApiErrorResponse>(serializer).Error;
                    throw new ApiRequestException(error.Code, statusCode, error.Message);
                }

                return (ApiResponse)envelope.ToObject(type, serializer);
            }
            catch (JsonException error)
            {
                throw new ApiRequestException(success ? "INVALID_RESPONSE" : "HTTP_ERROR", statusCode,
                    success ? "The server returned an invalid response." : $"Request failed with HTTP {statusCode}.",
                    error);
            }
        }
    }
}
