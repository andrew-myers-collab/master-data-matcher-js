# master-data-matcher-js

[![ci](https://github.com/andrew-myers-collab/master-data-matcher-js/actions/workflows/ci.yml/badge.svg)](https://github.com/andrew-myers-collab/master-data-matcher-js/actions/workflows/ci.yml)

JavaScript (Node 22, no dependencies) port of `master-data-matcher`, a Python tool. Two customer or item lists often describe the same real entities with different spelling, address format, and phone format. An ERP migration or a master data cleanup must find these pairs before it can merge them. This tool normalizes both lists, finds candidate pairs with blocking, scores each pair from 0 to 100, sorts each pair into AUTO match, REVIEW, or NONMATCH, and writes a merge plan with survivorship rules. It can also find duplicates inside one list. The port keeps the rules, rule IDs, rounding, exit codes, and CSV and JSON output of the original, so a reader can compare the two implementations.

## Quick start

```
git clone <this repo>
cd master-data-matcher-js
node bin/cli.js demo
node --test
```

The demo writes all files to `demo_out/`. Other commands:

```
node bin/cli.js match --a samples/customer/customers_a.csv --b samples/customer/customers_b.csv --kind customer --out out
node bin/cli.js match --a samples/customer/customers_a.csv --kind customer --out out_dedupe
node bin/cli.js resolve --out out --decisions decisions.csv
node bin/cli.js evaluate --out out --truth samples/customer/truth.csv
node bin/cli.js demo --extended
```

`npm run demo` and `npm test` do the same as the first two commands. Exit code 0 means OK. Exit code 2 means an input error: a missing file or column, a duplicate id, or a bad option.

## Sample output

From `node bin/cli.js demo`:

```
== 2. match A to B
mode two-list, kind customer: A=266 rows, B=230 rows
candidates 882, reduction ratio 0.9856, blocks skipped 0
AUTO 81, REVIEW 69, NONMATCH 732, clusters 81
sample AUTO pairs:
  P000001  A-0001 ~ B-0132  score 100.0  PHONE_POSTAL
  P000002  A-0008 ~ B-0201  score 100.0  TAXID_EQUAL
top REVIEW pairs:
  P000082  A-0211 ~ B-0079  score  92.5  PHONE_POSTAL;NAME_GUARD
  P000083  A-0003 ~ B-0097  score  91.4  PHONE_POSTAL
auto precision 1.0000, recall (AUTO+REVIEW) 1.0000, review rate 0.4600

== 3. match A to itself (dedupe)
candidates 441, reduction ratio 0.9875, blocks skipped 0
AUTO 18, REVIEW 0, NONMATCH 423, clusters 14
dedupe groups found 14 of 14, false merges 0
```

From `node bin/cli.js demo --extended`:

```
default options: error: ids must be unique across both lists, e.g. K-0001
shared ids + country ca    AUTO  18, REVIEW  12, precision 1.0000, recall 1.0000
+ dotted suffix            AUTO  30, REVIEW   0, precision 1.0000, recall 1.0000
+ blank city exclude       AUTO  29, REVIEW   1, precision 1.0000, recall 1.0000
```

## Scoring

Every field is normalized first (accent fold, case fold, `&` to `and`, punctuation removed, abbreviations expanded, legal suffixes such as `Inc` and `LLC` removed, suite numbers removed, phone reduced to 10 digits, ZIP reduced to 5 digits). The raw values stay in the output.

| Component | Weight | Similarity (0 to 1) | Exists when |
|---|---|---|---|
| Name | 0.50 | `0.6 * sequence ratio + 0.4 * token Jaccard` | always |
| Address | 0.35 | `0.60 * street + 0.15 * city + 0.25 * postal`, halved when states differ | both street values are set |
| Phone | 0.15 | 1.0 equal, 0.6 same last 7 digits, else 0 | both phones are valid |

`S = 100 * weighted sum / sum of the weights of the existing components`, rounded half up to 1 decimal.

| Rule | Effect |
|---|---|
| FLR1 `PHONE_POSTAL` | phone and ZIP equal: S is at least 75 |
| FLR2 `TAXID_EQUAL` | tax ids equal: S is at least 75 |
| VET1 `TAXID_CONFLICT` | tax ids differ: S is at most 60, never AUTO |
| AUTO | `S >= 92`, name_sim >= 0.85, 2 or more components, no veto |
| REVIEW | `S >= 75` and not AUTO (`NAME_GUARD` or `FEW_COMPONENTS` tells why AUTO failed) |
| NONMATCH | all other pairs; kept in `scored_pairs.csv` when S >= 50 |

Thresholds are options (`--auto`, `--review`). Item lists use a small profile: description similarity (weight 0.50, the `name_sim` column) and manufacturer part number (weight 0.50, the `addr_sim` column).

## Blocking

Blocking scores only pairs that share at least one key: BLK1 (ZIP5 and first 4 characters of the name key), BLK2 (last 7 digits of a valid phone), BLK3 (Soundex of the first name token and state). Items use the first 4 characters of the part number, and Soundex of the first description token with the unit of measure. A block with more than `--max-block-pairs` pairs (default 5000) is skipped and counted as `blocks_skipped` in `stats.json`.

## Output files

`scored_pairs.csv`, `matches.csv`, `review_queue.csv`, `merge_plan.csv`, and `stats.json`, with the same columns, row order, and key order as the original. A steward writes `decisions.csv` (`pair_id,decision` with `accept` or `reject`); `resolve` rewrites `matches.csv` and `merge_plan.csv`. The input files are never written.

Options (all off by default): `--dotted-suffix`, `--blank-city legacy|exclude`, `--allow-shared-ids`, `--country us|ca`.

## Design notes

- Plain CommonJS modules, no dependency. `package.json` has only name, version, scripts, and engines.
- `src/difflib.js` is a small port of the longest-matching-block ratio of the Python `SequenceMatcher` with `autojunk=False`. The numbers must equal the original, so the algorithm is the same.
- `src/pyfmt.js` formats numbers like the original: `%.4f` rounds half to even on the exact binary value, floats such as `92.0` keep `.0` in JSON, and `sum` of floats uses the compensated algorithm of Python 3.12 and later. Without these, a score could differ in the last digit.
- With `--allow-shared-ids`, a record key is the list letter plus the id, so sort order equals the original order of `(list, id)`.
- Output is deterministic: sorted pairs, `\n` line ends, sorted JSON keys.
- Fixed weights, not learned ones. The three outcomes follow Fellegi and Sunter, "A Theory of Record Linkage", JASA 64(328), 1969. Soundex is the American Soundex as the U.S. National Archives describes it.

## Differences from the original

- `generate-sample` is not ported. It needs the random number generator of the original runtime to give the same files. The committed sample files in `samples/` are the files that `generate-sample --seed 11 --kind customer`, `--kind item`, and `--seed 21 --kind round1` wrote; the port copies them. The command gives exit code 2.
- The first demo line reads `== 1. load sample (seed 11, committed files)` instead of `== 1. generate-sample (seed 11)`. All other demo lines are the same.
- HTML output, SVG output, and web pages: the original has none.
- Option parsing is hand-written. It accepts long options, `--name=value`, and a unique prefix. The error text for a bad option differs from the original; the exit code (2) is the same. `-h` prints a one-line usage.
- `stats.json` holds the absolute paths of the inputs, as in the original. The golden files replace these paths with relative paths.
- Text handling is ASCII after accent folding. A letter outside ASCII next to a dotted run can change the `\b` word boundary between the two runtimes (not tested).

## Limits

- US and Canadian formats only: 5-digit ZIP (or, with `--country ca`, a 6-character postal code), 10-digit NANP phone, 2-letter state or province. `--country` applies to the whole run.
- No transliteration beyond ASCII folding. No geocoding. No machine learning. No web UI.
- `L.L.C.` with periods splits into single letters and is not removed as a suffix, unless you use `--dotted-suffix`.
- Two blank city values count as a city match, unless you use `--blank-city exclude`.
- In two-list mode the ids must be unique across both lists, unless you use `--allow-shared-ids`.
- The tool does not write to any system. The merge plan is a proposal for a person to review.

All data is synthetic. Names, streets, cities, tax ids, and part numbers are invented; phone numbers use the fictional 555-01xx range.

## License

MIT. See [LICENSE](LICENSE).
