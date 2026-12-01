using UnityEngine;

namespace CaseClosed.Investigation
{
    // Short, original cues with no downloaded audio assets.
    internal sealed class StudioAudio
    {
        internal enum Cue { Dial, Paper, Speech, Match, Miss }

        private const string Preference = "CaseClosed.Sound";
        private const int SampleRate = 22050;
        private readonly AudioSource source;
        private readonly AudioClip[] clips;

        internal bool Muted { get; private set; }

        internal StudioAudio(GameObject host)
        {
            Muted = PlayerPrefs.GetInt(Preference, 1) == 0;
            source = host.AddComponent<AudioSource>();
            source.playOnAwake = false;
            source.spatialBlend = 0;
            clips = new[] {
                Tone("Tuner click", .052f, 640, 285, .18f, .15f),
                Tone("Evidence slip", .115f, 510, 710, .13f, .6f),
                Tone("Voice blip", .074f, 290, 235, .15f, .045f),
                Tone("Match chime", .28f, 445, 667, .22f, .03f),
                Tone("Miss", .18f, 260, 142, .2f, .06f)
            };
        }

        internal void Toggle()
        {
            Muted = !Muted;
            PlayerPrefs.SetInt(Preference, Muted ? 0 : 1);
            PlayerPrefs.Save();
            if (Muted) source.Stop();
            else Play(Cue.Dial);
        }

        internal void Play(Cue cue)
        {
            if (!Muted) source.PlayOneShot(clips[(int)cue]);
        }

        internal void Release()
        {
            if (source != null) source.Stop();
            foreach (var clip in clips)
                if (clip != null) Object.Destroy(clip);
        }

        private static AudioClip Tone(string name, float duration, float start, float end, float level, float grain)
        {
            var samples = new float[Mathf.RoundToInt(SampleRate * duration)];
            float phase = 0;
            uint noise = 17;
            for (int i = 0; i < samples.Length; i++)
            {
                float t = (float)i / samples.Length;
                phase += 2 * Mathf.PI * Mathf.Lerp(start, end, t) / SampleRate;
                noise ^= noise << 13;
                noise ^= noise >> 17;
                noise ^= noise << 5;
                float texture = (noise & 1023) / 511.5f - 1;
                float envelope = Mathf.Min(1, t * 32) * Mathf.Pow(1 - t, 2);
                samples[i] = level * envelope * (Mathf.Sin(phase) + .23f * Mathf.Sin(2 * phase) + grain * texture);
            }
            var clip = AudioClip.Create(name, samples.Length, 1, SampleRate, false);
            clip.SetData(samples, 0);
            return clip;
        }
    }
}
