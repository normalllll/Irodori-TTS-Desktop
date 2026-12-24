---
name: irodori-tts-desktop
description: Generate Japanese speech with the Irodori TTS Desktop app and write its text tags. Use when asked to produce voice lines, narration, dialogue or audio samples through the app's MCP server or local API, to write or fix the [tags] and <scoped tags> of a text, to pick tag wordings, or to train or fine-tune a LoRA model with the app's command line.
---

# Irodori TTS Desktop

The app runs Irodori-TTS v5, a Japanese text-to-speech model. How the text is tagged
decides whether it sounds acted or read aloud: **untagged text comes out flat**, even with
an emotional Style caption. Most of the work of a good request is writing the text.

## Renamed in API version 2

A breaking change: what was called a voice is a LoRA model. The old names are refused.

| Before | Now |
| --- | --- |
| tool `list_voices` | `list_lora_models` (LoRA models only); base models: `list_base_models` |
| argument and field `voice_id` | `lora_model_id` |
| path `/v1/voices` | `/v1/lora-models`, `/v1/base-models` |
| `voices[].base` | `lora_models[].base_name` |
| data folder `voices/<id>/voice.json` | `lora_models/<id>/lora_model.json` |

`voice_caption` and `cfg_voice` keep their names. Search the user's scripts, MCP configuration
and prompts for the old names, for example with
`grep -rnE "list_voices|voice_id|/v1/voices" <files>`. Tell the user what you find, and change it
only after the user agrees. The README has the full table.

## What there is

| Tool | Use |
| --- | --- |
| MCP server `irodori_tts.mcp_server` | `synthesize`, `synthesize_batch`, `get_task`, `list_lora_models`, `list_base_models` need the app open with Local API on in Settings. `search_tags`, `check_text`, `read_guide` work without it. |
| Local HTTP API | The same generation on `127.0.0.1:7863`; see the README. |
| `python irodori_cli.py infer` / `train` | The fork's `infer.py` and `train.py`, run from `backend/` without the app. Guides: `running` and `training`. |

Guides named below are read with `read_guide(name)`; in a checkout they are files too:
this folder, `backend/third_party/Irodori-TTS/skills/irodori-tts/` and its `docs/`.

## Workflow

1. **Pick the model.** `list_lora_models` gives the trained and imported LoRA models; pass the
   `id` of one as `lora_model_id`, or leave it out to speak with the base model. With the base
   model, a `voice_caption` describes the voice only when the user said something about it;
   otherwise leave it out and the model picks one that suits the text. Settings left out use
   what the app saved for that model.
2. **Decide the situation** before choosing any wording: narration, talk, character
   acting, close-mic or whispered, or an adult scene. It decides which wordings and how
   many tags (guide `tags`; adult scenes: guide `adult`).
3. **Write the text** by the rules below, taking wordings from the lists for that situation
   in guide `tags`. Those lists cover most lines.
4. **Look up a wording only when the lists lack it**: read one vocabulary page from the
   index below, or call `search_tags` for a specific nuance.
5. **Call `check_text`** with the text, the situation and the expected length. Fix every
   error and reconsider each warning before generating.
6. **Generate** with `synthesize`. Generation is random: for anything that matters, make 2
   to 4 takes with different seeds and let the user choose. You cannot hear the result; say
   what you could not verify.

## Tagging rules

- **Delivery tags** `[calm, measured narration]` hold two or three English descriptors
  separated by commas, lower case. One at the start of the text; another only where the
  delivery changes. A bare `[sad]` is weaker than `[tearful, trembling]`.
- **Event tags** `[soft inhalation]`, `[sharp gasp]`, `[pause]` make a sound at their point:
  at the start, at the end, or after `、` `…` `。` `?` `!`, never inside a word. Adjectives
  pick the sound: `[gasp]`, `[sharp gasp]` and `[shaky gasp]` differ.
- **Scoped tags** wrap words and must be closed. Only seven exist: `<soft>`, `<whisper>`,
  `<slow>`, `<fast>`, `<forceful>`, `<emphasis>`, `<stress>`. `<soft>` and `<whisper>`
  usually wrap the whole text with the delivery tag inside (`<soft>[gentle, breathy]…</soft>`);
  `<emphasis>` wraps a word; the delivery tag goes before `<forceful>`, `<fast>`, `<slow>`.
  `<whisper>` is whispering; `<soft>` is a quiet voice, not a whisper.
- **Amount**: plain reading and talk take few tags (often one); acted lines two to three
  per five seconds; whispered and close lines more, mostly breaths; adult scenes more still.
  Delivery tags are about one per text; the rest are sounds. `check_text` compares a text
  with these figures.
- **Never**: Japanese tags, stage directions such as `(laughs)`, invented scoped tags such as
  `<angry>`, voice descriptions in tags (`[young woman]`), long sentences in a tag.
- A sound spelled in kana is spoken (`ふふっ`); a tag makes the sound without words. For a
  rare sound write both: `[coughing]ごほっ、ごほっ`.

## Finding a wording

The model knows the wordings of its training data best. Prefer, in this order: the
situation lists of guide `tags`, tier 1 of a vocabulary page, tier 2, a `search_tags`
result. A wording found nowhere is a gamble; `check_text` reports it with near ones.

Keep the choice yours, not the page's:

- Choose the wording for what the line needs, not because it is on the page you just read.
- Read the `adult` page only for an adult scene. The other pages hold no sexual vocabulary.
- Vary wordings between lines the way the situation lists do; do not repeat one tag on
  every line.

Each page lists one family of meaning, tier 1 first. Tier 3 wordings and combinations
joined by `and` or `with` are left off the pages; `search_tags` finds them.

<!-- vocabulary index: written by backend/scripts/build_tag_vocabulary.py -->
| Page | Read it for | Listed (tier 1 / 2) | Searchable only (tier 3 and combinations) | Size |
| --- | --- | --- | --- | --- |
| `vocabulary/emotion.md` | a line has a feeling or attitude not in the situation lists | 369 / 270 | 6456 | ~1900 tokens |
| `vocabulary/manner.md` | breathy, shaky, whispered, loud, fast or slow delivery | 71 / 76 | 277 | ~500 tokens |
| `vocabulary/narration.md` | narration, news, announcements, lectures, casual talk | 41 / 157 | 614 | ~1200 tokens |
| `vocabulary/breath.md` | a breath between phrases | 124 / 261 | 1326 | ~2100 tokens |
| `vocabulary/gasp.md` | surprise, fear, effort, a sudden realisation | 43 / 112 | 885 | ~800 tokens |
| `vocabulary/sigh.md` | relief, weariness, longing | 39 / 111 | 689 | ~800 tokens |
| `vocabulary/laugh.md` | giggles, chuckles, laughter | 23 / 62 | 366 | ~400 tokens |
| `vocabulary/cry.md` | sad or pained lines | 35 / 122 | 696 | ~800 tokens |
| `vocabulary/pant.md` | running, effort, exhaustion | 8 / 17 | 246 | ~100 tokens |
| `vocabulary/vocal.md` | hums, groans, screams, coughs, hesitation sounds | 38 / 339 | 1812 | ~2100 tokens |
| `vocabulary/mouth.md` | kisses, lip smacks, swallowing | 1 / 5 | 25 | ~100 tokens |
| `vocabulary/pause.md` | a silence of a chosen length | 8 / 13 | 31 | ~100 tokens |
| `vocabulary/adult.md` | an adult scene, together with the adult guide | 28 / 97 | 1532 | ~800 tokens |
<!-- end of vocabulary index -->

## Training a LoRA model

In the app, a project on the Models page holds the recordings of one speaker: import them,
review the transcripts, preprocess and train. The LoRA models then appear in
`list_lora_models`. Without the app,
`python irodori_cli.py prepare-manifest` and `python irodori_cli.py train` take the fork's
options (guide `training`: data, LoRA and full fine-tuning, resuming, memory). Tags in
training transcripts follow the same rules as above.

## Guides

| Name | Contents |
| --- | --- |
| `tags` | Placement, dependable wordings by situation, rare sounds, examples |
| `adult` | Adult scenes: vocabulary, structure, examples |
| `captions` | Voice and Style captions |
| `voice` | Reference audio, one voice across lines, long texts |
| `running` | `infer.py` options, guidance scales, fixing typical problems |
| `tag-examples` | About 100 tagged texts by use |
| `upstream-skill` | The model's own agent guide, with the full rules and length guidance |
| `training` | Preparing data and training |
| `vocabulary/<page>` | A page of the index above |
