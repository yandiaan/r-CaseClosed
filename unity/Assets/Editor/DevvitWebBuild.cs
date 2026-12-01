using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace CaseClosed.Editor
{
    public static class DevvitWebBuild
    {
        private const string BuildName = "CaseClosed";

        [MenuItem("CaseClosed/Build Devvit Web")]
        public static void Export()
        {
            string[] scenes = EditorBuildSettings.scenes
                .Where(scene => scene.enabled)
                .Select(scene => scene.path)
                .ToArray();
            if (scenes.Length == 0)
            {
                throw new BuildFailedException("Enable at least one scene in Build Profiles.");
            }

            string project = Directory.GetParent(Application.dataPath).FullName;
            string output = Path.Combine(project, "Builds", "Web");
            string published = Path.GetFullPath(Path.Combine(project, "..", "src", "client", "public", "Build"));
            WebGLCompressionFormat previousCompression = PlayerSettings.WebGL.compressionFormat;
            bool previousFallback = PlayerSettings.WebGL.decompressionFallback;

            try
            {
                PlayerSettings.WebGL.decompressionFallback = true;
                string gzip = Build(scenes, Path.Combine(output, "gzip", BuildName), WebGLCompressionFormat.Gzip);
                string plain = Build(scenes, Path.Combine(output, "plain", BuildName), WebGLCompressionFormat.Disabled);

                string[] exports =
                {
                    Path.Combine(gzip, BuildName + ".data.unityweb"),
                    Path.Combine(gzip, BuildName + ".wasm.unityweb"),
                    Path.Combine(plain, BuildName + ".framework.js")
                };
                foreach (string file in exports)
                {
                    if (!File.Exists(file))
                    {
                        throw new BuildFailedException("Expected Web build asset missing: " + file);
                    }
                }

                // Keep the patched Reddit loader and refresh its three payload files.
                Directory.CreateDirectory(published);
                foreach (string file in exports)
                {
                    File.Copy(file, Path.Combine(published, Path.GetFileName(file)), overwrite: true);
                }

                var streaming = Path.Combine(Directory.GetParent(gzip).FullName, "StreamingAssets");
                foreach (var language in new[] { "en", "id" })
                {
                    foreach (var table in new[] { "case.json", "ui.json" })
                    {
                        var relative = Path.Combine("i18n", language, table);
                        var source = Path.Combine(streaming, relative);
                        var destination = Path.Combine(published, relative);
                        if (File.Exists(source))
                        {
                            Directory.CreateDirectory(Path.GetDirectoryName(destination));
                            File.Copy(source, destination, overwrite: true);
                        }
                        else if (File.Exists(destination))
                        {
                            File.Delete(destination);
                        }
                    }
                }

                long bytes = exports.Sum(file => new FileInfo(file).Length);
                Debug.Log($"Exported {BuildName} Devvit payload: {bytes:N0} bytes to {published}");
            }
            finally
            {
                PlayerSettings.WebGL.compressionFormat = previousCompression;
                PlayerSettings.WebGL.decompressionFallback = previousFallback;
            }
        }

        private static string Build(string[] scenes, string destination, WebGLCompressionFormat compression)
        {
            Directory.CreateDirectory(destination);
            PlayerSettings.WebGL.compressionFormat = compression;
            BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = scenes,
                locationPathName = destination,
                target = BuildTarget.WebGL,
                options = BuildOptions.None
            });

            if (report.summary.result != BuildResult.Succeeded)
            {
                throw new BuildFailedException($"Web build ({compression}) ended with {report.summary.result}.");
            }

            return Path.Combine(destination, "Build");
        }
    }
}
