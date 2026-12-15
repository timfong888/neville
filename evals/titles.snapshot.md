# Title eval – issue #397

## Summary

| Model | Format pass rate | Avg cost/title | p50 latency | p90 latency |
|---|---|---|---|---|
| `anthropic/claude-haiku-5.5` | 20/20 pass | avg cost $0.0536m | p50 713ms | p90 1074ms |
| `x-ai/grok-4.6` | 20/20 pass | avg cost $n/a | p50 8001ms | p90 8002ms |

## Per-script results

| # | Model | Pass | Title | Cost | Latency |
|---|---|---|---|---|---|
| 1 | claude-haiku-5.5 | ✅ | I AM FINANCIALLY FREE AND AT EASE | $0.0518m | 1074ms |
| 1 | grok-4.6 | ✅ | I AM I BREATHE SLOWLY AND FEEL THE | n/a | 8005ms |
| 2 | claude-haiku-5.5 | ✅ | I AM AT HOME IN MY HOUSE BY THE SEA | $0.0529m | 724ms |
| 2 | grok-4.6 | ✅ | I AM THE DOOR OPENS AND THE LIGHT | n/a | 8002ms |
| 3 | claude-haiku-5.5 | ✅ | I AM AT EASE WITH LOVE THAT IS REAL | $0.0513m | 685ms |
| 3 | grok-4.6 | ✅ | I AM SHE IS ACROSS THE TABLE AND | n/a | 8001ms |
| 4 | claude-haiku-5.5 | ✅ | I AM STRONG AND MOVING WITH EASE | $0.0493m | 724ms |
| 4 | grok-4.6 | ✅ | I AM I TAKE THE STAIRS AND MY | n/a | 8002ms |
| 5 | claude-haiku-5.5 | ✅ | I AM I OPEN THE LAPTOP AND THE | $0.0642m | 822ms |
| 5 | grok-4.6 | ✅ | I AM I OPEN THE LAPTOP AND THE | n/a | 8002ms |
| 6 | claude-haiku-5.5 | ✅ | I AM CONFIDENT AND HEARD WITH EASE | $0.0508m | 939ms |
| 6 | grok-4.6 | ✅ | I AM I STAND AT THE PODIUM AND | n/a | 8000ms |
| 7 | claude-haiku-5.5 | ✅ | I AM I CLOSE MY EYES AND THE | $0.0559m | 938ms |
| 7 | grok-4.6 | ✅ | I AM I CLOSE MY EYES AND THE | n/a | 8002ms |
| 8 | claude-haiku-5.5 | ✅ | I AM READY AND VALUED IN MY NEW ROLE | $0.0504m | 574ms |
| 8 | grok-4.6 | ✅ | I AM THE LETTER IS OPEN ON THE | n/a | 8001ms |
| 9 | claude-haiku-5.5 | ✅ | I AM HEALED AND CLOSE TO THOSE I LOVE | $0.0519m | 672ms |
| 9 | grok-4.6 | ✅ | I AM MY SISTER IS ACROSS FROM I | n/a | 8002ms |
| 10 | claude-haiku-5.5 | ✅ | I AM STRONG AND STEADY THROUGH EVERY … | $0.0530m | 645ms |
| 10 | grok-4.6 | ✅ | I AM I STEP ONTO THE PLATFORM AND | n/a | 8001ms |
| 11 | claude-haiku-5.5 | ✅ | I AM A LEADER WHOSE BUSINESS IS REAL … | $0.0548m | 680ms |
| 11 | grok-4.6 | ✅ | I AM THE OFFICE IS QUIET AND THE | n/a | 8001ms |
| 12 | claude-haiku-5.5 | ✅ | I AM AT PEACE IN THE QUIET MORNING LIGHT | $0.0526m | 636ms |
| 12 | grok-4.6 | ✅ | I AM I WAKE BEFORE THE ALARM AND | n/a | 8002ms |
| 13 | claude-haiku-5.5 | ✅ | I AM MY FATHER IS ON THE PHONE | $0.0631m | 1104ms |
| 13 | grok-4.6 | ✅ | I AM MY FATHER IS ON THE PHONE | n/a | 8001ms |
| 14 | claude-haiku-5.5 | ✅ | I AM PROUD OF THE WORK I HAVE MADE | $0.0501m | 662ms |
| 14 | grok-4.6 | ✅ | I AM THE GALLERY WALL HOLDS MY WORK | n/a | 8002ms |
| 15 | claude-haiku-5.5 | ✅ | I AM FREE TO EXPLORE THE WORLD WITHOU… | $0.0550m | 702ms |
| 15 | grok-4.6 | ✅ | I AM THE SUITCASE IS IN THE HALL | n/a | 8001ms |
| 16 | claude-haiku-5.5 | ✅ | I AM THE SCREEN SHOWS THE RESULTS AND | $0.0629m | 903ms |
| 16 | grok-4.6 | ✅ | I AM THE SCREEN SHOWS THE RESULTS AND | n/a | 8000ms |
| 17 | claude-haiku-5.5 | ✅ | I AM AT PEACE WITH MY BODY AND MY FOOD | $0.0526m | 675ms |
| 17 | grok-4.6 | ✅ | I AM MY BODY IS AT A HEALTHY | n/a | 8002ms |
| 18 | claude-haiku-5.5 | ✅ | I AM FREE FROM DEBT AND AT PEACE | $0.0497m | 878ms |
| 18 | grok-4.6 | ✅ | I AM THE DEBT IS GONE AND THE | n/a | 8001ms |
| 19 | claude-haiku-5.5 | ✅ | I AM ALREADY STILL AND AT PEACE | $0.0488m | 679ms |
| 19 | grok-4.6 | ✅ | I AM THE MEDITATION IS FINISHED AND THE | n/a | 8001ms |
| 20 | claude-haiku-5.5 | ✅ | I AM STEADY AND READY FOR WHAT COMES … | $0.0516m | 713ms |
| 20 | grok-4.6 | ✅ | I AM THE CONTRACT IS SIGNED AND THE | n/a | 8000ms |

Generated 2026-12-01T20:00:37.209Z