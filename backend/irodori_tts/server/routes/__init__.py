"""The app's routes by domain. The external API's routes are in `external`."""

from . import (
    diagnostics,
    environment,
    generation,
    projects,
    resources,
    tags,
    tasks,
    training,
    voice_groups,
    voices,
)

ROUTERS = [
    tasks.router,
    environment.router,
    resources.router,
    voices.router,
    voice_groups.router,
    projects.router,
    training.router,
    generation.router,
    tags.router,
    diagnostics.router,
]
