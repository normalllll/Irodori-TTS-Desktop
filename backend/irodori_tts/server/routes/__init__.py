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
    voices,
)

ROUTERS = [
    tasks.router,
    environment.router,
    resources.router,
    voices.router,
    projects.router,
    training.router,
    generation.router,
    tags.router,
    diagnostics.router,
]
