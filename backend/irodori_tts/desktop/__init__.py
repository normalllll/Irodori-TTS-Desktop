"""Chinese desktop application. Compute dependencies are imported by workers only."""

APP_VERSION = "0.3.0"
PROJECT_VERSION = 1
INITIALIZATION_RULES_VERSION = 2
# The codec's latent frames per second, and the longest clip the model generates or trains on.
FRAMES_PER_SECOND = 25
MAX_CLIP_SECONDS = 60
MAX_CLIP_FRAMES = MAX_CLIP_SECONDS * FRAMES_PER_SECOND
# Automatic transcription: the backend that writes the transcript and the one that checks it.
ASR_DEFAULT_MAIN = "whisper-large-v3"
ASR_DEFAULT_CHECK = "qwen3-asr"
