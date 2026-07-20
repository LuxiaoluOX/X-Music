import type { Track } from "./music";

export const mockTracks: Track[] = [
  {
    id: "night-drive",
    title: "Night Drive",
    artist: "Open Skies",
    album: "Neon Horizon",
    durationMs: 373_000,
    durationLabel: "6:13",
    coverGradient: "from-[#ff9966] via-[#ff5e62] to-[#6a11cb]",
    audioUrl: "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3",
    accent: "#ff8a5b",
    lyrics: [
      { id: "nd-1", startMs: 0, endMs: 13000, text: "City lights are bending in the rear-view glow" },
      { id: "nd-2", startMs: 13000, endMs: 26000, text: "Midnight writes a rhythm on the empty road" },
      { id: "nd-3", startMs: 26000, endMs: 39000, text: "Every mile is humming like a silver wire" },
      { id: "nd-4", startMs: 39000, endMs: 52000, text: "We keep chasing echoes through the satellite fire" },
      { id: "nd-5", startMs: 52000, endMs: 65000, text: "Hold this moment steady while the skyline sways" },
      { id: "nd-6", startMs: 65000, endMs: 78000, text: "Let the engine sing us into brighter days" },
    ],
  },
  {
    id: "blue-hour",
    title: "Blue Hour",
    artist: "Glass Harbor",
    album: "After Sunset",
    durationMs: 348_000,
    durationLabel: "5:48",
    coverGradient: "from-[#2b5876] via-[#4e4376] to-[#1c2541]",
    audioUrl: "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3",
    accent: "#7fd1ff",
    lyrics: [
      { id: "bh-1", startMs: 0, endMs: 12000, text: "Soft horizons shimmer where the evening starts to bloom" },
      { id: "bh-2", startMs: 12000, endMs: 24000, text: "Windows catch the last of day and turn the room to blue" },
      { id: "bh-3", startMs: 24000, endMs: 36000, text: "There is calm between the sirens and the distant train" },
      { id: "bh-4", startMs: 36000, endMs: 48000, text: "Like a quiet conversation hanging in the rain" },
      { id: "bh-5", startMs: 48000, endMs: 60000, text: "Stay a little longer in the color of the tide" },
      { id: "bh-6", startMs: 60000, endMs: 72000, text: "We can watch the dark arrive without a place to hide" },
    ],
  },
];
