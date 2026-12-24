"""Automatic transcription: the models offered (`catalog`), the packages some of them need
(`addons`), running one over audio (`recognition`) and the task that adds recordings with their
transcripts to a project (`importing`).

Workers import this package. Heavy packages are imported inside the loaders, after the worker
was launched with the add-on folders in front of its path."""

from .addons import (
    ADDONS,
    addon_state,
    install_addon,
    launch_environment,
    missing_addons,
    remove_addon,
    required_addons,
)
from .catalog import (
    BACKEND_BY_KEY,
    BACKEND_KEYS,
    BACKENDS,
    DEFAULT_CHECK,
    DEFAULT_MAIN,
    NO_CHECK,
    backend_for,
    choice,
    download_models,
    installed,
    missing_downloads,
    missing_models,
    removal_size,
    remove_backend,
    selection,
    spare_addon,
    usable_choice,
)
from .importing import edited_losses, run_import
from .recognition import FIT_RESERVE_GB

__all__ = [
    "ADDONS",
    "BACKENDS",
    "BACKEND_BY_KEY",
    "BACKEND_KEYS",
    "DEFAULT_CHECK",
    "DEFAULT_MAIN",
    "FIT_RESERVE_GB",
    "NO_CHECK",
    "addon_state",
    "backend_for",
    "choice",
    "download_models",
    "edited_losses",
    "install_addon",
    "installed",
    "launch_environment",
    "missing_addons",
    "missing_downloads",
    "missing_models",
    "removal_size",
    "remove_addon",
    "remove_backend",
    "required_addons",
    "run_import",
    "selection",
    "spare_addon",
    "usable_choice",
]
