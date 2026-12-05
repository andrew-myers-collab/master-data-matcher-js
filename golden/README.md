# Golden cases

Each folder holds the inputs (`input/`), the steps (`case.json`), and the files that the original
Python tool `master-data-matcher` wrote for those steps (`expected/`). The original ran on its
synthetic sample data, so these files are real output of the original and not invented values.
`expected/stdout.txt` is the text that the steps printed. In `expected/stats.json` the `inputs` paths
are replaced with the relative paths `input/a.csv` and `input/b.csv`, because the original writes
absolute paths.

| Case | What it covers |
|---|---|
| `clean` | Small hand-written lists. All pairs are AUTO, no review. |
| `defects` | The customer sample with planted defects. Match, evaluate, resolve with scripted decisions, evaluate again. |
| `dedupe` | One-list duplicate search in the customer sample, with the cluster truth file. |
| `items` | The item profile (description and part number). |
| `edge_round1` | Edge case: shared ids, Canadian postal codes, dotted suffixes, blank city excluded. |
| `edge_thresholds` | Edge case: custom `--auto`, `--review`, and a small `--max-block-pairs` that skips a block. |

`node --test` runs each case through the port and compares every output file with `expected/`.
