using System.IO;
using UnityEditor;
using UnityEditor.Build;
using UnityEngine;

namespace CaseClosed.Editor
{
    internal sealed class SharedDataBuild : BuildPlayerProcessor
    {
        public override int callbackOrder => 0;

        public override void PrepareForBuild(BuildPlayerContext context)
        {
            var shared = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "src", "shared"));
            foreach (var language in new[] { "en", "id" })
            {
                foreach (var table in new[] { "case.json", "ui.json" })
                {
                    var relative = $"i18n/{language}/{table}";
                    var file = Path.Combine(shared, relative);
                    if (File.Exists(file))
                        context.AddAdditionalPathToStreamingAssets(file, relative);
                }
            }

            // Generated results include case reveals and belong only in development builds.
            if ((context.BuildPlayerOptions.options & BuildOptions.Development) != 0)
            {
                foreach (var fixture in Directory.GetFiles(Path.Combine(shared, "mocks"), "*.json"))
                    context.AddAdditionalPathToStreamingAssets(fixture, "mocks/" + Path.GetFileName(fixture));

                var sceneMocks = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "MockData"));
                foreach (var fixture in Directory.GetFiles(sceneMocks, "*.json"))
                    context.AddAdditionalPathToStreamingAssets(fixture, "scene-mocks/" + Path.GetFileName(fixture));
            }
        }
    }
}
