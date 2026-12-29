// The mountain under a full moon (tasks/plan-night.md; Night in the menu). Only numbers: look.js makes the light of them, shaders/sky.glsl.js
// the moon and the stars, finish.js the film. Pure JS, no imports.
//
// It is not a dark day: the light is the moon's (bluer, and the sky much darker against the snow than by day), and the picture is
// exposed for a night, so the snow stays clearly lit and everything on it can be read at speed.
export const NIGHT = {
  // for look.setWeather({ ..., moon })
  moon: {
    from: 150, up: 18,            // where its light comes from: degrees from north, and above the horizon. The run goes south: ahead, to the left
    seen: 9,                      // where you see it, lower than its light comes from: riding, the picture ends some 13 to 17 degrees up
    size: 0.95,                   // degrees from its middle to its edge (the real one: 0.26; it always feels bigger than it is)
    light: [0.46, 0.70, 1.22],    // its light against the sun's, by colour
    haze: [0.15, 0.23, 0.36],     // ...and caught in the haze: the glow round it
    mist: [0.70, 0.92, 1.26],     // ...and on the sea of mist, by colour
    sky: [0.07, 0.10, 0.15],      // the sky's against that: what you see up there and what lights the shade
    shade: [24, 11.5, 6],         // ...and how much more of it reaches the shade than you see; less blue too, or what the moon touches there looks pink
    loose: [0.92, 0.97, 1.03],    // the snow that flies against the snow that lies, by colour
    exposure: 0.54,               // of the day's
    face: [1.1, 1.04, 0.94], stars: 2.4, // the moon's own colour, and how bright the stars are
  },
  streaks: 0.25, cloudShade: 0.35, // high clouds and their shade on the mountain
  snowWarm: [0.97, 1.0, 1.05], snowCool: [0.66, 0.90, 1.34],
  // for finish.js, over the day's
  film: { glow: 0.42, glowFrom: 0.62, contrast: [1.12, 1.15], pivot: 0.5, colour: 0.82, shadowTint: [-0.004, 0.002, 0.018], lightTint: [0, 0.001, 0.004], usual: 0.42, follow: 0.2, least: 0.94, most: 1.1 },
};
