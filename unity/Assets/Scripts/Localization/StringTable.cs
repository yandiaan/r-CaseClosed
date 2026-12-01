using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.RegularExpressions;
using CaseClosed.Api;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace CaseClosed.Localization
{
    public sealed class StringTable
    {
        private static readonly Regex Placeholder = new(@"\{([\w.]+)\}");
        private readonly Dictionary<string, string> english = new(StringComparer.Ordinal);
        private readonly Dictionary<string, string> indonesian = new(StringComparer.Ordinal);

        public string Language { get; set; }

        public StringTable(string language = "en") => Language = language;

        public static async Awaitable<StringTable> Load(string language)
        {
            var table = new StringTable(language);
            foreach (var code in new[] { "en", "id" })
            {
                table.Add(code, await SharedJson.Read($"i18n/{code}/case.json"));
                table.Add(code, await SharedJson.Read($"i18n/{code}/ui.json"));
            }
            return table;
        }

        public void Add(string language, string json)
        {
            if (!string.IsNullOrWhiteSpace(json))
                AddEntries(JObject.Parse(json), language == "id" ? indonesian : english, "");
        }

        public bool HasCurrentTranslation(string key) =>
            key != null && (Language == "id" ? indonesian : english).ContainsKey(key);

        public string T(LocText text) => T(text?.Key, text?.Params);

        public string T(string key, IReadOnlyDictionary<string, object> parameters = null)
        {
            if (key == null)
                return "[null]";
            if (!(Language == "id" && indonesian.TryGetValue(key, out var template)) &&
                !english.TryGetValue(key, out template))
                return "[" + key + "]";
            if (parameters == null || parameters.Count == 0)
                return template;

            return Placeholder.Replace(template, match => parameters.TryGetValue(match.Groups[1].Value, out var value)
                ? Convert.ToString(value, CultureInfo.InvariantCulture)
                : match.Value);
        }

        private static void AddEntries(JObject source, IDictionary<string, string> target, string prefix)
        {
            foreach (var property in source.Properties())
            {
                string key = prefix + property.Name;
                if (property.Value is JObject nested)
                    AddEntries(nested, target, key + ".");
                else if (property.Value.Type == JTokenType.String)
                    target[key] = (string)property.Value;
            }
        }
    }
}
