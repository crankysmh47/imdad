# Live Backend Model & OSRM Benchmark Results

- **ASR**: `faster-whisper` (`small`, CUDA `float16`)
- **LLM**: `Qwen/Qwen2.5-Coder-1.5B-Instruct` (CUDA `bfloat16`, quote-validated)
- **Test Audio**: 5 synthesized Pakistani Urdu (`ur_PK-fasih-medium`) 16 kHz mono PCM calls streamed over `/api/v1/voice`

| Call | Scenario | First Partial (target <= 3.0s) | Proposal Latency (target <= 5.0s) | Transcript | Action / Resources |
| --- | --- | --- | --- | --- | --- |
| 1 | Faizabad crash + injury | 1.98s | 4.506s | فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں، ایک شخص زخمی ہے۔ | `suggest_dispatch` / `['ambulance']` |
| 2 | Later fire escalation (same case) | 0.71s | 4.096s | اب گاڑی میں آگ لگ گئی ہے۔ | `suggest_dispatch` / `['ambulance', 'fire']` |
| 3 | Crash with negated fire | 1.114s | 2.971s | گاڑی ٹکرائی ہے، مگر آگ نہیں لگی۔ | `suggest_dispatch` / `['ambulance']` |
| 4 | Office hours non-emergency | 0.708s | 2.088s | دفتر کے اوقات کیا ہے؟ | `review_non_emergency` / `[]` |
| 5 | Islamabad Blue Area unconscious | 6.424s | 8.755s | اسلام آباد، بلیو ایریا میں ایک شخص بے ہوش ہے۔ | `suggest_dispatch` / `['ambulance']` |

## OSRM & Status Delivery Checks
- **Rawalpindi top candidate**: `{'unit_id': 'RWP-A2', 'capability': 'ambulance', 'start': [73.0755, 33.642], 'eta_seconds': 333, 'source': 'osrm'}` (route source `osrm`, `18` geometry points)
- **Islamabad top candidate**: `{'unit_id': 'ISB-A2', 'capability': 'ambulance', 'start': [73.0735, 33.7045], 'eta_seconds': 178, 'source': 'osrm'}`
- **Crew `depart` -> Caller `en_route` lag**: `26.5 ms` (target <= 2000 ms)
- **SRS Latency Targets Passed**: partials `4/5`, proposals `4/5`
