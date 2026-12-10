"""The app's routes by domain. The external API's routes are in `external`."""

from . import (
    diagnostics,
    environment,
    generation,
    models,
    projects,
    resources,
    tags,
    tasks,
    training,
)

ROUTERS = [
    tasks.router,
    environment.router,
    resources.router,
    models.router,
    projects.router,
    training.router,
    generation.router,
    tags.router,
    diagnostics.router,
]
