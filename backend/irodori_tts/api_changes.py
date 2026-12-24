"""The version of the local API and the MCP tools, and what a client that still uses the names
of an earlier version is told. Standard library only: the MCP server imports it."""

from __future__ import annotations

# 2: what was called a voice is a LoRA model. Raise it with every breaking change.
API_VERSION = 2

# Old name -> new name.
RENAMED_TOOLS = {"list_voices": "list_lora_models"}
RENAMED_PARAMETERS = {"voice_id": "lora_model_id"}
RENAMED_PATHS = {"/v1/voices": "/v1/lora-models"}
# Names that changed in what the API answers and in the files of the data folder.
RENAMED_FIELDS = {
    "voices (in the answer of the list)": "lora_models",
    "voices[].base": "lora_models[].base_name",
    "voices/<id>/voice.json (data folder)": "lora_models/<id>/lora_model.json",
    "voice, voice_id (generation.json)": "lora_model, lora_model_id",
}

WHAT_TO_DO = (
    "Nothing was run. Version 2 of the Irodori TTS Desktop API is a breaking change. Search the "
    "user's scripts, MCP configuration and prompts for the old names (list_voices, voice_id, "
    "/v1/voices), tell the user what you find, and change it only after the user agrees."
)


def renamed(kind: str, old: str, new: str) -> str:
    """The answer to a request that uses an old name."""
    return f"The {kind} {old} is now {new}. {WHAT_TO_DO}"


def upgrade_note() -> str:
    """What the MCP server tells every agent before anything else."""
    lines = [
        f"BREAKING CHANGE: this is version {API_VERSION} of the Irodori TTS Desktop API. The names "
        "below changed, and the old ones are refused.",
        "",
        *(
            f"- {old} -> {new}"
            for names in (RENAMED_TOOLS, RENAMED_PARAMETERS, RENAMED_PATHS, RENAMED_FIELDS)
            for old, new in names.items()
        ),
        "",
        "The list holds LoRA models only; the base model is what speaks without lora_model_id, "
        "and list_base_models lists the installed ones. voice_caption and cfg_voice keep their "
        "names: they describe the sound of a voice.",
        "",
        "Before you use these tools for the user, check whether their scripts, MCP configuration "
        "or prompts still use an old name. Tell the user what you find, and change it only after "
        "the user agrees.",
    ]
    return "\n".join(lines)


def version_problem(given) -> str | None:
    """Why this copy of the MCP server cannot talk to an app with this API version."""
    if given == API_VERSION:
        return None
    app = f"version {given}" if isinstance(given, int) else "an earlier version"
    return (
        f"The running Irodori TTS Desktop app has {app} of the local API, and this MCP server "
        f"needs version {API_VERSION}. The app and the MCP server come from the same repository: "
        "tell the user to update both to the same version and to restart them. Nothing was run."
    )
