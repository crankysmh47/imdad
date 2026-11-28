# Dispatcher 3D implementation

The dispatcher alone uses MapLibre GL JS, a local branded style, keyless OpenFreeMap vector tiles and optional Mapzen terrain. Caller and crew retain their existing Leaflet views.

The live voice strip wraps the existing PCM transport. The waveform is based on received or captured audio, with listening, processing, reply and error states. Provisional text stays distinct from final turns. Place underlines focus the matching training landmark on the map.

The locating sequence uses a single cancellable animation frame timeline. API scene coordinates take precedence over approximate local training landmarks. It ends in a static text result with the point and source. Replay and reduced motion are supported.

## Contract limits

Confidence, alternate routes and current congestion are absent. Crews can share device GPS from an active assignment. A curved path is explicitly labeled simulated when road geometry is absent. Assignments retain server-authorized human approval. City controls preview coverage and preserve the session desk. Dispatchers can confirm a suggested scene or ask the caller to correct it.

## Checks

- Shared HTTP/WebSocket smoke passed before and after the work.
- Locating phase and Urdu/English landmark checks passed.
- WebGL-disabled fallback passed in Chrome.
- The three-role report, review and assignment path was exercised at six widths. The pre-WebGL lifecycle test completed 20 opening/closing cycles without JavaScript errors.
- Direct software-rendered WebGL test measured about 30.5 frames/s at overview and 26.6 frames/s during the locating sequence. These are SwiftShader measurements. Hardware GPU testing remains necessary for the target 30–60 frames/s.
- No retained-memory-growth claim is made. Lifecycle cleanup was exercised, but a controlled browser heap comparison is still required.

## Hosted check

Use configured server inference providers and fictional Urdu speech, confirm the first crash and follow-up fire, test both voice directions and assignment conflicts. Test WebGL, provider errors, context loss and reduced motion on the demonstration laptop and a physical phone. External tile, font glyph and elevation hosts must be reachable for 3D. The local 2D map covers Twin Cities when the external services fail.
