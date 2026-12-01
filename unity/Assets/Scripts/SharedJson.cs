using System.IO;
using UnityEngine;
using UnityEngine.Networking;

namespace CaseClosed
{
    internal static class SharedJson
    {
        public static async Awaitable<string> Read(string relativePath)
        {
#if UNITY_EDITOR
            var file = relativePath.StartsWith("scene-mocks/", System.StringComparison.Ordinal)
                ? Path.Combine(Application.dataPath, "..", "MockData", relativePath.Substring("scene-mocks/".Length))
                : Path.Combine(Application.dataPath, "..", "..", "src", "shared", relativePath);
            await Awaitable.MainThreadAsync();
            return File.Exists(file) ? File.ReadAllText(file) : null;
#else
            var root = Application.streamingAssetsPath.TrimEnd('/');
#if !UNITY_WEBGL && !UNITY_ANDROID
            var file = Path.Combine(root, relativePath);
            await Awaitable.MainThreadAsync();
            return File.Exists(file) ? File.ReadAllText(file) : null;
#else
            using var request = UnityWebRequest.Get(root + "/" + relativePath);
            request.timeout = 15;
            try { await request.SendWebRequest(); }
            catch (System.Exception) when (request.responseCode == 404) { return null; }
            if (request.responseCode == 404)
                return null;
            if (request.result != UnityWebRequest.Result.Success)
                throw new IOException($"Could not read {relativePath}: {request.error}");
            return request.downloadHandler.text;
#endif
#endif
        }
    }
}
