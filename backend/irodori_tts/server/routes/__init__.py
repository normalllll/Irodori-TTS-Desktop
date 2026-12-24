"""The app's routes by domain. The external API's routes are in `external`."""

from . import (
    diagnostics,
    environment,
    generation,
    lora_models,
    model_groups,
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
    lora_models.router,
    model_groups.router,
    projects.router,
    training.router,
    generation.router,
    tags.router,
    diagnostics.router,
]
