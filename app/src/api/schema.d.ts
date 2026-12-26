/**
 * Generated from the backend OpenAPI description by `bun run gen:api`. Do not edit.
 */

export interface paths {
  '/v1/tasks': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** List Tasks */
    get: operations['list_tasks_v1_tasks_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/tasks/busy': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Busy
     * @description Whether either lane runs a task; the compute task is the one described.
     */
    get: operations['busy_v1_tasks_busy_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/tasks/stop': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Stop Current
     * @description Stop whatever runs, in both lanes, at its next safe point (training saves first).
     */
    post: operations['stop_current_v1_tasks_stop_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/compute': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Compute */
    get: operations['compute_v1_compute_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/compute/unload': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Unload
     * @description End the idle compute process, which gives all of its memory back; the next generation
     *     starts it again. Refused while compute work runs; downloads go on.
     */
    post: operations['unload_v1_compute_unload_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/tasks/{task_id}/detail': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Detail */
    get: operations['detail_v1_tasks__task_id__detail_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/tasks/{task_id}/log': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Log
     * @description The end of the worker's output (prints and tracebacks).
     */
    get: operations['log_v1_tasks__task_id__log_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/tasks/{task_id}/force-stop': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Force Stop
     * @description End the task's process now; what it has not saved is lost.
     */
    post: operations['force_stop_v1_tasks__task_id__force_stop_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/tasks/{task_id}/retry': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Retry
     * @description Start a task that failed or stopped again, with fresh output folders.
     */
    post: operations['retry_v1_tasks__task_id__retry_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/environment': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Environment
     * @description GPU and card memory, versions and folders. The device is looked at once and kept;
     *     `refresh` looks again.
     */
    get: operations['environment_v1_environment_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/storage': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Storage
     * @description Files the app can clean up: partial downloads, temporary files, old checkpoints.
     */
    get: operations['storage_v1_storage_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/storage/clean': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Clean */
    post: operations['clean_v1_storage_clean_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/settings': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Get Settings */
    get: operations['get_settings_v1_settings_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    /** Patch Settings */
    patch: operations['patch_settings_v1_settings_patch']
    trace?: never
  }
  '/v1/resources': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Resources */
    get: operations['resources_v1_resources_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/resources/downloads': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Download */
    post: operations['download_v1_resources_downloads_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/resources/pytorch/import': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Import Pytorch */
    post: operations['import_pytorch_v1_resources_pytorch_import_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/resources/verify': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Verify
     * @description Check every downloaded file against its recorded hash.
     */
    post: operations['verify_v1_resources_verify_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/resources/repair': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Repair
     * @description Download again what the check found damaged.
     */
    post: operations['repair_v1_resources_repair_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/resources/bases/{base_id}/update': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Update Base
     * @description Move a catalog base to the newest revision of its repository.
     */
    post: operations['update_base_v1_resources_bases__base_id__update_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/resources/bases/{base_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    post?: never
    /** Remove Base */
    delete: operations['remove_base_v1_resources_bases__base_id__delete']
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/asr': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Speech Recognition */
    get: operations['speech_recognition_v1_asr_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/asr/addons/{key}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    post?: never
    /** Remove Addon */
    delete: operations['remove_addon_v1_asr_addons__key__delete']
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/asr/models/{key}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    post?: never
    /**
     * Remove Asr Models
     * @description Delete a speech recognition model, and its add-on when no other installed one needs it.
     */
    delete: operations['remove_asr_models_v1_asr_models__key__delete']
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/model-packs/import': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Import Pack
     * @description Import model files on this machine: an Irodori TTS base model (folder or checkpoint),
     *     or the files of the models the app downloads (a folder, a zip or 7z, or one file), as
     *     downloaded from their repositories or exported by another copy of the app.
     */
    post: operations['import_pack_v1_model_packs_import_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/model-packs/export': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Export Pack
     * @description Every downloaded model into one zip, for someone who cannot download.
     */
    post: operations['export_pack_v1_model_packs_export_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/lora-models': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** List Lora Models */
    get: operations['list_lora_models_v1_lora_models_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/lora-models/{lora_model_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Get Lora Model */
    get: operations['get_lora_model_v1_lora_models__lora_model_id__get']
    put?: never
    post?: never
    /**
     * Delete
     * @description Delete an imported LoRA model's files. A trained LoRA model goes with its run.
     */
    delete: operations['delete_v1_lora_models__lora_model_id__delete']
    options?: never
    head?: never
    /**
     * Rename
     * @description Rename an imported LoRA model (a trained one takes its run's name).
     */
    patch: operations['rename_v1_lora_models__lora_model_id__patch']
    trace?: never
  }
  '/v1/lora-models/{lora_model_id}/export': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Export
     * @description Package the LoRA model's adapter and settings as a zip file.
     */
    post: operations['export_v1_lora_models__lora_model_id__export_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/lora-models/import/candidates': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Candidates
     * @description The LoRA models a package or folder holds, and why any of them cannot be used here.
     */
    post: operations['candidates_v1_lora_models_import_candidates_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/lora-models/import': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Import One
     * @description Import one LoRA model of a package (`folder` names which, when it holds several).
     */
    post: operations['import_one_v1_lora_models_import_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/lora-models/{lora_model_id}/sample': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Sample
     * @description A new sample of an imported LoRA model, kept in its folder.
     */
    post: operations['sample_v1_lora_models__lora_model_id__sample_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/lora-models/{lora_model_id}/preview': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Preview
     * @description The LoRA model's sample audio.
     */
    get: operations['preview_v1_lora_models__lora_model_id__preview_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/lora-models/{lora_model_id}/avatar': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Lora Model Avatar
     * @description The model's picture; a trained model's is its project's.
     */
    get: operations['lora_model_avatar_v1_lora_models__lora_model_id__avatar_get']
    /**
     * Set Lora Model Avatar
     * @description An imported model's picture; a trained model takes its project's.
     */
    put: operations['set_lora_model_avatar_v1_lora_models__lora_model_id__avatar_put']
    post?: never
    /** Remove Lora Model Avatar */
    delete: operations['remove_lora_model_avatar_v1_lora_models__lora_model_id__avatar_delete']
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/model-groups': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** List Groups */
    get: operations['list_groups_v1_model_groups_get']
    put?: never
    /** Create Group */
    post: operations['create_group_v1_model_groups_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/model-groups/{group_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    post?: never
    /**
     * Remove Group
     * @description Delete a category; the models in it stay, without one.
     */
    delete: operations['remove_group_v1_model_groups__group_id__delete']
    options?: never
    head?: never
    /** Rename Group */
    patch: operations['rename_group_v1_model_groups__group_id__patch']
    trace?: never
  }
  '/v1/model-groups/members': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    /** Move Members */
    put: operations['move_members_v1_model_groups_members_put']
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** List Projects */
    get: operations['list_projects_v1_projects_get']
    put?: never
    /** Create */
    post: operations['create_v1_projects_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/unavailable/relocate': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Relocate
     * @description Point the list at the folder a project was moved to. Refused when that folder holds
     *     another project.
     */
    post: operations['relocate_v1_projects_unavailable_relocate_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/unavailable/remove': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Remove Unavailable
     * @description Take a project that cannot be opened off the list; nothing on disk is touched.
     */
    post: operations['remove_unavailable_v1_projects_unavailable_remove_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/unlisted/ignore': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Ignore Unlisted
     * @description Leave these projects unlisted and do not mention them again.
     */
    post: operations['ignore_unlisted_v1_projects_unlisted_ignore_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/import': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Import Package
     * @description Unpack a project package; IDs already in use here are replaced.
     */
    post: operations['import_package_v1_projects_import_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/open': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Open Projects
     * @description Register an existing project folder, or every project folder inside a folder.
     */
    post: operations['open_projects_v1_projects_open_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Get Project */
    get: operations['get_project_v1_projects__project_id__get']
    put?: never
    post?: never
    /**
     * Delete
     * @description Take a project off the list; with `files`, delete its folder too. A project whose
     *     files cannot all be deleted stays on the list, to be deleted again.
     */
    delete: operations['delete_v1_projects__project_id__delete']
    options?: never
    head?: never
    /** Rename */
    patch: operations['rename_v1_projects__project_id__patch']
    trace?: never
  }
  '/v1/projects/{project_id}/export': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Export */
    post: operations['export_v1_projects__project_id__export_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/materials/import': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Import Recordings
     * @description Copy the audio of a folder into the project, with transcripts from a CSV (or from
     *     text files beside the audio).
     */
    post: operations['import_recordings_v1_projects__project_id__materials_import_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/materials/{material_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    /** Edit */
    patch: operations['edit_v1_projects__project_id__materials__material_id__patch']
    trace?: never
  }
  '/v1/projects/{project_id}/materials/remove': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Remove */
    post: operations['remove_v1_projects__project_id__materials_remove_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/materials/reviewed': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Reviewed
     * @description Mark transcripts as read: they no longer need review.
     */
    post: operations['reviewed_v1_projects__project_id__materials_reviewed_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/materials/adopt-check': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Adopt
     * @description Take what the second recognizer heard as the transcript of these recordings.
     */
    post: operations['adopt_v1_projects__project_id__materials_adopt_check_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/materials/included': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Include
     * @description Train on these recordings, or leave them out; one with a problem stays out.
     */
    post: operations['include_v1_projects__project_id__materials_included_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/materials/{material_id}/audio': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Recording Audio */
    get: operations['recording_audio_v1_projects__project_id__materials__material_id__audio_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/peaks': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Peaks
     * @description The outline of every recording, for the recordings list. Ones not drawn yet (or drawn
     *     from audio since replaced) are drawn now.
     */
    get: operations['peaks_v1_projects__project_id__peaks_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/voice-captions': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    /**
     * Voice Captions
     * @description The model's voice captions, which every recording trains with.
     */
    put: operations['voice_captions_v1_projects__project_id__voice_captions_put']
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/transcript-template': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Template
     * @description A transcript CSV to fill in (file_name, text, style_caption).
     */
    get: operations['template_v1_transcript_template_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/transcribe': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Transcribe */
    post: operations['transcribe_v1_projects__project_id__transcribe_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/material-issues': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Issues
     * @description Every reason the included recordings and voice captions cannot be preprocessed, all
     *     at once; empty when preprocessing can start.
     */
    get: operations['issues_v1_projects__project_id__material_issues_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/initialize': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Initialize
     * @description Preprocess the included recordings into training data. A project that was prepared
     *     before is prepared again from the current recordings.
     */
    post: operations['initialize_v1_projects__project_id__initialize_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/images/preview': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Image Preview
     * @description A picture on this computer, upright and scaled down, to choose a crop from.
     */
    post: operations['image_preview_v1_images_preview_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/avatar': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Project Avatar */
    get: operations['project_avatar_v1_projects__project_id__avatar_get']
    /**
     * Set Project Avatar
     * @description The project's picture, which every model trained in it shows.
     */
    put: operations['set_project_avatar_v1_projects__project_id__avatar_put']
    post?: never
    /** Remove Project Avatar */
    delete: operations['remove_project_avatar_v1_projects__project_id__avatar_delete']
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/recommend': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Recommend
     * @description Plan steps and batch size for the included recordings and this card; the task's
     *     result carries the values.
     */
    post: operations['recommend_v1_projects__project_id__recommend_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/runs': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** List Runs */
    get: operations['list_runs_v1_projects__project_id__runs_get']
    put?: never
    /**
     * Create
     * @description Create a run on a base (the generation base by default) and, with `start`, train it.
     */
    post: operations['create_v1_projects__project_id__runs_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/runs/{run_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Get Run */
    get: operations['get_run_v1_projects__project_id__runs__run_id__get']
    put?: never
    post?: never
    /**
     * Delete
     * @description Delete a run with its checkpoints and samples.
     */
    delete: operations['delete_v1_projects__project_id__runs__run_id__delete']
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/runs/{run_id}/resume': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Resume
     * @description Continue a stopped or interrupted run from its latest saved checkpoint.
     */
    post: operations['resume_v1_projects__project_id__runs__run_id__resume_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/runs/{run_id}/extend': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Extend
     * @description Let a finished run train on to `total` steps.
     */
    post: operations['extend_v1_projects__project_id__runs__run_id__extend_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/runs/{run_id}/stop': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Stop
     * @description Save a checkpoint and stop the run's training (or the sample made during it).
     */
    post: operations['stop_v1_projects__project_id__runs__run_id__stop_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/runs/{run_id}/series': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Series
     * @description Loss by step over every task that trained the run, and the time spent.
     */
    get: operations['series_v1_projects__project_id__runs__run_id__series_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/runs/{run_id}/checkpoints': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Checkpoints */
    get: operations['checkpoints_v1_projects__project_id__runs__run_id__checkpoints_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/runs/{run_id}/sample': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Sample
     * @description Generate a sample of a checkpoint. While the run trains, training saves and pauses
     *     for it and resumes afterwards.
     */
    post: operations['sample_v1_projects__project_id__runs__run_id__sample_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/runs/{run_id}/files/{path}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Run File
     * @description A file in the run's folder, such as a sample's audio.
     */
    get: operations['run_file_v1_projects__project_id__runs__run_id__files__path__get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/{project_id}/runs/{run_id}/register': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Register
     * @description Keep a checkpoint as a LoRA model of its own, apart from the run's checkpoint retention.
     */
    post: operations['register_v1_projects__project_id__runs__run_id__register_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/generation/parameters': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Parameters
     * @description The LoRA model's saved settings (the base model's without `lora_model_id`).
     */
    get: operations['parameters_v1_generation_parameters_get']
    /** Save Parameters */
    put: operations['save_parameters_v1_generation_parameters_put']
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/generation/references': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Reference
     * @description Copy a reference recording into the data folder and describe it.
     */
    post: operations['reference_v1_generation_references_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/generation/references/{name}/audio': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Reference Audio
     * @description A reference recording's copy in the data folder, by its file name (the last part of a
     *     reference's `path`). Range requests are answered.
     */
    get: operations['reference_audio_v1_generation_references__name__audio_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/generation': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Generate
     * @description Generate with the settings given (the page sends what it shows).
     */
    post: operations['generate_v1_generation_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/batch/parse': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Parse
     * @description Read batch input and check every item, all problems at once.
     */
    post: operations['parse_v1_batch_parse_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/generation/batch': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Batch */
    post: operations['batch_v1_generation_batch_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/history': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * History
     * @description Generations, newest first.
     */
    get: operations['history_v1_history_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/history/{record_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    post?: never
    /** Delete Record */
    delete: operations['delete_record_v1_history__record_id__delete']
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/history/remove': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Remove Records
     * @description Delete these generations; one that cannot be deleted does not stop the others.
     */
    post: operations['remove_records_v1_history_remove_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/history/{record_id}/audio': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Record Audio
     * @description A generation's audio, or one of its candidates (from 0). Range requests are answered,
     *     for the waveform player.
     */
    get: operations['record_audio_v1_history__record_id__audio_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/history/{record_id}/export-name': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Export Name
     * @description The file name to offer when a generation (or one of its candidates) is saved.
     */
    get: operations['export_name_v1_history__record_id__export_name_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/history/{record_id}/export': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Export Record */
    post: operations['export_record_v1_history__record_id__export_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/history/export': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Export Several
     * @description Several generations into a folder, under the file names of their batch or named after
     *     their LoRA model, line and time.
     */
    post: operations['export_several_v1_history_export_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/tags/dictionary': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Dictionary */
    get: operations['dictionary_v1_tags_dictionary_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/tags/check': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Check */
    post: operations['check_v1_tags_check_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/diagnostics/export': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Export
     * @description A zip of the environment, the task records and the crash logs and dumps (with the
     *     running logs when asked). No recordings, transcripts or weights.
     */
    post: operations['export_v1_diagnostics_export_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/diagnostics/client-error': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Client Error
     * @description An uncaught frontend error, kept in `<data>/logs/client-errors.log`.
     */
    post: operations['client_error_v1_diagnostics_client_error_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/status': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Status */
    get: operations['status_v1_status_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/generate': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Generate
     * @description Generate speech for one text with a LoRA model's saved settings and these values over them.
     */
    post: operations['generate_v1_generate_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/batch': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Batch
     * @description Generate several texts, one file each.
     */
    post: operations['batch_v1_batch_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/tasks/{task_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Task */
    get: operations['task_v1_tasks__task_id__get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/tasks/{task_id}/cancel': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Cancel
     * @description Stop the running task at its next safe point.
     */
    post: operations['cancel_v1_tasks__task_id__cancel_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/audio/{record_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Audio
     * @description A generation's audio. Range requests are answered, for players that seek.
     */
    get: operations['audio_v1_audio__record_id__get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
}
export type webhooks = Record<string, never>
export interface components {
  schemas: {
    /** Accepted */
    Accepted: {
      /**
       * Ok
       * @default true
       */
      ok: boolean
    }
    /** AddProjects */
    AddProjects: {
      /** Folder */
      folder: string
    }
    /** AddonView */
    AddonView: {
      /** Key */
      key: string
      /** Ready */
      ready: boolean
      /** Size */
      size: number
      /** Download Size */
      download_size: number
      /** Replaces */
      replaces: boolean
    }
    /** AsrBackendView */
    AsrBackendView: {
      /** Key */
      key: string
      /** Title */
      title: string
      /** Addon */
      addon: string | null
      /** Vram */
      vram: number
      /** Size */
      size: number
      /** Models Ready */
      models_ready: boolean
      /** Ready */
      ready: boolean
      /** Missing */
      missing: components['schemas']['NeededDownload'][]
      /** Frees */
      frees: number
      /** Removes Addon */
      removes_addon: boolean
      /** Recommended */
      recommended: boolean
      /** Recommended As */
      recommended_as: ('main' | 'check') | null
      /** Hint */
      hint:
        | string
        | {
            [key: string]: unknown
          }
    }
    /** AsrChoice */
    AsrChoice: {
      /** Main */
      main: string
      /** Check */
      check: string
    }
    /** AsrResponse */
    AsrResponse: {
      /** Main */
      main: string
      /** Check */
      check: string
      /** Use Main */
      use_main: string | null
      /** Use Check */
      use_check: string
      /** Addons */
      addons: components['schemas']['AddonView'][]
      /** Backends */
      backends: components['schemas']['AsrBackendView'][]
    }
    /** AvatarSource */
    AvatarSource: {
      /** Path */
      path: string
    }
    /** AvatarState */
    AvatarState: {
      /** Avatar */
      avatar?: string | null
    }
    /** BatchItem */
    BatchItem: {
      /** Text */
      text: string
      /** Voice Caption */
      voice_caption?: string | null
      /** Style Caption */
      style_caption?: string | null
      /** File Name */
      file_name?: string | null
    }
    /** BatchItemInput */
    BatchItemInput: {
      /** Text */
      text: string
      /** Voice Caption */
      voice_caption?: string | null
      /** Style Caption */
      style_caption?: string | null
      /** File Name */
      file_name?: string | null
    }
    /** BatchRequest */
    BatchRequest: {
      /** Lora Model Id */
      lora_model_id?: string | null
      /** Voice Caption */
      voice_caption?: string | null
      /** Style Caption */
      style_caption?: string | null
      /** Seed */
      seed?: number | null
      /** Steps */
      steps?: number | null
      /** Num Steps */
      num_steps?: number | null
      /** Num Candidates */
      num_candidates?: number | null
      /** Seconds */
      seconds?: number | null
      /** Duration Scale */
      duration_scale?: number | null
      /** Cfg Text */
      cfg_text?: number | null
      /** Cfg Voice */
      cfg_voice?: number | null
      /** Cfg Style */
      cfg_style?: number | null
      /** Cfg Tag */
      cfg_tag?: number | null
      /** Cfg Speaker */
      cfg_speaker?: number | null
      /** Speaker Strength */
      speaker_strength?: number | null
      /** Trim Tail */
      trim_tail?: boolean | null
      /** Items */
      items: (string | components['schemas']['BatchItemInput'])[]
    }
    /** BatchStart */
    BatchStart: {
      /** Lora Model Id */
      lora_model_id?: string | null
      settings: components['schemas']['GenerationSettings']
      /** Items */
      items: components['schemas']['BatchItem'][]
    }
    /**
     * BusyState
     * @description Whether work is running, and what: the exit flow asks before it closes.
     */
    BusyState: {
      /** Busy */
      busy: boolean
      task?: components['schemas']['TaskView'] | null
      /**
       * Saves On Stop
       * @default false
       */
      saves_on_stop: boolean
    }
    /** Candidate */
    Candidate: {
      /** Folder */
      folder: string
      /** Name */
      name: string
      /** Problem */
      problem?:
        | string
        | {
            [key: string]: unknown
          }
        | null
    } & {
      [key: string]: unknown
    }
    /** CandidateList */
    CandidateList: {
      /** Candidates */
      candidates: components['schemas']['Candidate'][]
    }
    /** CheckRequest */
    CheckRequest: {
      /** Text */
      text: string
    }
    /** CheckResponse */
    CheckResponse: {
      /** Issues */
      issues: components['schemas']['TagIssue'][]
    }
    /** Checkpoint */
    Checkpoint: {
      /** Step */
      step: number
      /** Path */
      path: string
      /** Name */
      name: string
      /** Resumable */
      resumable: boolean
      /** Sample */
      sample: string | null
      /** Sample Text */
      sample_text: string | null
      /** Source */
      source: string | null
    }
    /** CheckpointList */
    CheckpointList: {
      /** Checkpoints */
      checkpoints: components['schemas']['Checkpoint'][]
      /** Can Sample During Training */
      can_sample_during_training: boolean
    }
    /** CleanRequest */
    CleanRequest: {
      /** Ids */
      ids: string[]
    }
    /** ClientError */
    ClientError: {
      /** Message */
      message: string
      /**
       * Stack
       * @default
       */
      stack: string
      /**
       * Url
       * @default
       */
      url: string
      /**
       * Kind
       * @default
       */
      kind: string
    }
    /** ComputeState */
    ComputeState: {
      /** Model Loaded */
      model_loaded: boolean
    }
    /** Count */
    Count: {
      /** Count */
      count: number
    }
    /** CreateProject */
    CreateProject: {
      /** Name */
      name: string
    }
    /** CreateRun */
    CreateRun: {
      /** Name */
      name: string
      /** Values */
      values: {
        [key: string]: unknown
      }
      /** Base */
      base?: string | null
      /**
       * Start
       * @default true
       */
      start: boolean
    }
    /** CreatedRun */
    CreatedRun: {
      run: components['schemas']['Run']
      /** Task Id */
      task_id?: string | null
    }
    /** DeviceReport */
    DeviceReport: {
      gpu?: components['schemas']['Gpu'] | null
      /** Gpu Error */
      gpu_error?:
        | {
            [key: string]: unknown
          }
        | string
        | null
      /** Torch */
      torch?: string | null
      /** Cuda */
      cuda?: string | null
      /** Python */
      python: string
      /** System */
      system: string
      /** Cpu */
      cpu?: string | null
      /** Memory */
      memory?: number | null
    }
    /**
     * DownloadRequest
     * @description Keys of `downloads`: bases, variants and speech recognition backends.
     */
    DownloadRequest: {
      /** Keys */
      keys: string[]
    }
    /** DownloadView */
    DownloadView: {
      /** Key */
      key: string
      /** Title */
      title:
        | string
        | {
            [key: string]: unknown
          }
      /** Tier */
      tier: string
      /** Reason */
      reason:
        | string
        | {
            [key: string]: unknown
          }
      /** Backend */
      backend: string | null
      /** Base */
      base: string | null
      /** Variant */
      variant: string | null
      /** Size */
      size: number
      /** Missing Size */
      missing_size: number
      /** Installed */
      installed: boolean
    }
    /**
     * EditRecording
     * @description Fields left out keep their values.
     */
    EditRecording: {
      /** Text */
      text?: string | null
      /** Style Captions */
      style_captions?: string[] | null
      /** Included */
      included?: boolean | null
      /**
       * Reviewed
       * @default false
       */
      reviewed: boolean
    }
    /** EnvironmentResponse */
    EnvironmentResponse: {
      /** Version */
      version: string
      device: components['schemas']['DeviceReport']
      /** Card Memory Gb */
      card_memory_gb: number | null
      /** Data Root */
      data_root: string
      /** Cache Root */
      cache_root: string
      /** Long Paths */
      long_paths: boolean
      /** Paths Too Long */
      paths_too_long: string[]
      /** Settings Notice */
      settings_notice?:
        | {
            [key: string]: unknown
          }
        | string
        | null
      /** Data Notice */
      data_notice?:
        | {
            [key: string]: unknown
          }
        | string
        | null
    }
    /** ExportAudio */
    ExportAudio: {
      /** Destination */
      destination: string
      /** Candidate */
      candidate?: number | null
    }
    /** ExportBatch */
    ExportBatch: {
      /** Record Ids */
      record_ids: string[]
      /** Folder */
      folder: string
    }
    /** ExportLoraModel */
    ExportLoraModel: {
      /** Destination */
      destination: string
    }
    /** ExportName */
    ExportName: {
      /** Name */
      name: string
    }
    /** ExportResponse */
    ExportResponse: {
      /** Path */
      path: string
    }
    /** ExportedFiles */
    ExportedFiles: {
      /** Files */
      files: string[]
    }
    /** ExtendRequest */
    ExtendRequest: {
      /** Total */
      total: number
      /** Save Every */
      save_every: number
    }
    /**
     * GenerationSettings
     * @description A LoRA model's generation settings, as saved and as a generation takes them.
     */
    GenerationSettings: {
      /**
       * Voice Caption
       * @default
       */
      voice_caption: string
      /**
       * Style Caption
       * @default
       */
      style_caption: string
      /**
       * References
       * @default []
       */
      references: components['schemas']['Reference'][]
      /**
       * Trim Tail
       * @default true
       */
      trim_tail: boolean
      /**
       * Steps
       * @default 40
       */
      steps: number
      /**
       * Seed
       * @default -1
       */
      seed: number
      /**
       * Num Candidates
       * @default 1
       */
      num_candidates: number
      /**
       * Seconds
       * @default 0
       */
      seconds: number
      /**
       * Duration Scale
       * @default 1
       */
      duration_scale: number
      /**
       * Cfg Text
       * @default 3
       */
      cfg_text: number
      /**
       * Cfg Voice
       * @default 3
       */
      cfg_voice: number
      /**
       * Cfg Style
       * @default 5
       */
      cfg_style: number
      /**
       * Cfg Tag
       * @default 5
       */
      cfg_tag: number
      /**
       * Cfg Speaker
       * @default 5
       */
      cfg_speaker: number
      /**
       * Speaker Strength
       * @default 1
       */
      speaker_strength: number
    }
    /** Gpu */
    Gpu: {
      /** Name */
      name: string
      /** Driver */
      driver: string
      /** Total Mib */
      total_mib: number
      /** Used Mib */
      used_mib: number
      /** Compute Cap */
      compute_cap?: number | null
    }
    /**
     * GroupMembers
     * @description `group` is null to take them out of their category.
     */
    GroupMembers: {
      /** Ids */
      ids: string[]
      /** Group */
      group: string | null
    }
    /** GroupName */
    GroupName: {
      /** Name */
      name: string
    }
    /** HTTPValidationError */
    HTTPValidationError: {
      /** Detail */
      detail?: components['schemas']['ValidationError'][]
    }
    /** HistoryList */
    HistoryList: {
      /** Records */
      records: components['schemas']['HistoryRecord'][]
    }
    /** HistoryRecord */
    HistoryRecord: {
      /** Id */
      id: string
      /** Created */
      created: string
      /** Lora Model */
      lora_model: string
      /** Lora Model Id */
      lora_model_id?: string | null
      /** Audio */
      audio: string
      /** Duration */
      duration: number
      /** Seed */
      seed?: number | null
      /** Candidates */
      candidates?: string[] | null
      /** Batch */
      batch?: {
        [key: string]: unknown
      } | null
    } & {
      [key: string]: unknown
    }
    /** ImportLoraModel */
    ImportLoraModel: {
      /** Source */
      source: string
      /** Folder */
      folder?: string | null
    }
    /** ImportProject */
    ImportProject: {
      /** Archive */
      archive: string
    }
    /**
     * ImportRecordings
     * @description With `split`, recordings longer than a clip are cut after the import: their
     *     transcripts are divided among the clips where speech recognition finds the boundaries.
     */
    ImportRecordings: {
      /** Folder */
      folder: string
      /** Csv */
      csv?: string | null
      /**
       * Split
       * @default false
       */
      split: boolean
      /**
       * Download
       * @default false
       */
      download: boolean
      /**
       * Remove Edited
       * @default []
       */
      remove_edited: string[]
    }
    /** ImportResult */
    ImportResult: {
      /** Id */
      id: string
      /** Name */
      name: string
      /** Root */
      root: string
      /** Created */
      created: string
      /** Revision */
      revision: number
      /** Voice Captions */
      voice_captions: string[]
      /** Materials */
      materials: components['schemas']['Material'][]
      /** Initialization */
      initialization?: {
        [key: string]: unknown
      } | null
      /** Initialized */
      initialized: boolean
      /** Busy */
      busy: boolean
      /** Avatar */
      avatar?: string | null
      /** Imported */
      imported: components['schemas']['Material'][]
      /** Task Id */
      task_id?: string | null
    } & {
      [key: string]: unknown
    }
    /** ImportSource */
    ImportSource: {
      /** Source */
      source: string
    }
    /** IncludeRecordings */
    IncludeRecordings: {
      /** Ids */
      ids: string[]
      /** Included */
      included: boolean
    }
    /** InitializeRequest */
    InitializeRequest: {
      train?: components['schemas']['TrainAfter'] | null
    }
    /** InstalledBaseView */
    InstalledBaseView: {
      /** Bytes */
      bytes: number
      /** Id */
      id: string
      /** Name */
      name: string
      /** Source */
      source: string
      /** Repo */
      repo: string | null
      /** Revision */
      revision: string | null
      /** Has Standard */
      has_standard: boolean
      /** Variants */
      variants: string[]
    }
    /** Issue */
    Issue: {
      /** Material Id */
      material_id: string | null
      /** File Name */
      file_name: string | null
      /** Reason */
      reason:
        | string
        | {
            [key: string]: unknown
          }
    }
    /** IssueList */
    IssueList: {
      /** Issues */
      issues: components['schemas']['Issue'][]
    }
    /** LoraModel */
    LoraModel: {
      /** Id */
      id: string
      /** Source */
      source: string
      /** Name */
      name: string
      /** Created */
      created: string
      /** Step */
      step?: number | null
      /** Project Id */
      project_id?: string | null
      /** Project Name */
      project_name?: string | null
      /** Run Root */
      run_root?: string | null
      /** Preview */
      preview?: string | null
      /** Preview Status */
      preview_status?: string | null
      /** State */
      state: string
      /** Base Id */
      base_id?: string | null
      /** Base Name */
      base_name?: string | null
      /** Base Problem */
      base_problem?:
        | string
        | {
            [key: string]: unknown
          }
        | null
      /** Base Note */
      base_note?:
        | string
        | {
            [key: string]: unknown
          }
        | null
      /** Avatar */
      avatar?: string | null
    } & {
      [key: string]: unknown
    }
    /** LoraModelList */
    LoraModelList: {
      /** Lora Models */
      lora_models: components['schemas']['LoraModel'][]
    }
    /** Material */
    Material: {
      /** Id */
      id: string
      /** File Name */
      file_name: string
      /** Path */
      path: string
      /** Text */
      text: string
      /** Style Captions */
      style_captions: string[]
      /** Included */
      included: boolean
      /** Duration */
      duration?: number | null
      /** Error */
      error?:
        | string
        | {
            [key: string]: unknown
          }
        | null
      /**
       * Needs Review
       * @default false
       */
      needs_review: boolean
      /** Check Text */
      check_text?: string | null
      /**
       * Not Japanese
       * @default false
       */
      not_japanese: boolean
      /** Sha256 */
      sha256?: string | null
      /** Edited */
      edited?: boolean | null
      /**
       * Protected
       * @default false
       */
      protected: boolean
      /**
       * Transcribing
       * @default false
       */
      transcribing: boolean
    } & {
      [key: string]: unknown
    }
    /** ModelGroup */
    ModelGroup: {
      /** Id */
      id: string
      /** Name */
      name: string
    }
    /** ModelGroups */
    ModelGroups: {
      /** Groups */
      groups: components['schemas']['ModelGroup'][]
      /** Members */
      members: {
        [key: string]: string
      }
    }
    /** NeededDownload */
    NeededDownload: {
      /** Key */
      key: string
      /** Title */
      title:
        | string
        | {
            [key: string]: unknown
          }
      /** Size */
      size: number
    }
    /** PackExportRequest */
    PackExportRequest: {
      /** Destination */
      destination: string
    }
    /** PackImportRequest */
    PackImportRequest: {
      /** Source */
      source: string
    }
    /**
     * ParseRequest
     * @description Batch input as text (one item per line, or a table) or a file on this machine.
     */
    ParseRequest: {
      /** Text */
      text?: string | null
      /**
       * Format
       * @default lines
       * @enum {string}
       */
      format: 'lines' | 'csv' | 'tsv'
      /** Path */
      path?: string | null
    }
    /** ParseResponse */
    ParseResponse: {
      /** Items */
      items: components['schemas']['ParsedItem'][]
      /** Valid */
      valid: boolean
    }
    /** ParsedItem */
    ParsedItem: {
      /** Text */
      text: string
      /** Voice Caption */
      voice_caption?: string | null
      /** Style Caption */
      style_caption?: string | null
      /** File Name */
      file_name?: string | null
      /** Row */
      row: number
      /** Problem */
      problem?:
        | string
        | {
            [key: string]: unknown
          }
        | null
    }
    /**
     * Peaks
     * @description Waveform outlines by recording id: `count` (min, max) pairs of signed bytes (-127 to
     *     127 for -1 to 1), interleaved, in base64; empty when the audio cannot be read.
     */
    Peaks: {
      /** Count */
      count: number
      /** Peaks */
      peaks: {
        [key: string]: string
      }
    }
    /** Project */
    Project: {
      /** Id */
      id: string
      /** Name */
      name: string
      /** Root */
      root: string
      /** Created */
      created: string
      /** Revision */
      revision: number
      /** Voice Captions */
      voice_captions: string[]
      /** Materials */
      materials: components['schemas']['Material'][]
      /** Initialization */
      initialization?: {
        [key: string]: unknown
      } | null
      /** Initialized */
      initialized: boolean
      /** Busy */
      busy: boolean
      /** Avatar */
      avatar?: string | null
    } & {
      [key: string]: unknown
    }
    /** ProjectIds */
    ProjectIds: {
      /** Ids */
      ids: string[]
    }
    /** ProjectList */
    ProjectList: {
      /** Projects */
      projects: components['schemas']['ProjectSummary'][]
      /** Unavailable */
      unavailable: components['schemas']['UnavailableProject'][]
      /** Unlisted */
      unlisted: components['schemas']['UnlistedProject'][]
    }
    /** ProjectLocation */
    ProjectLocation: {
      /** Location */
      location: string
    }
    /** ProjectSummary */
    ProjectSummary: {
      /** Id */
      id: string
      /** Name */
      name: string
      /** Root */
      root: string
      /** Created */
      created: string
      /** Count */
      count: number
      /** Included */
      included: number
      /** Duration */
      duration: number
      /** Needs Review */
      needs_review: number
      /** Initialized */
      initialized: boolean
      /** Busy */
      busy: boolean
      /** Updated */
      updated: string
      /** Avatar */
      avatar?: string | null
    }
    /**
     * PytorchImportRequest
     * @description Wheel files of the compute environment on this machine.
     */
    PytorchImportRequest: {
      /** Files */
      files: string[]
    }
    /** PytorchSourceView */
    PytorchSourceView: {
      /** Key */
      key: string
      /** Host */
      host: string
    }
    /**
     * RecommendRequest
     * @description The new-run form's values (0 or null where the recommendation decides).
     */
    RecommendRequest: {
      /** Settings */
      settings: {
        [key: string]: unknown
      }
      /** Base */
      base?: string | null
    }
    /** RecordIds */
    RecordIds: {
      /** Record Ids */
      record_ids: string[]
    }
    /** RecordSummary */
    RecordSummary: {
      /** Id */
      id: string
      /** Text */
      text: string
      /** Duration */
      duration?: number | null
      /** Seed */
      seed?: number | null
      /** Sample Rate */
      sample_rate?: number | null
      /** Audio Url */
      audio_url: string
      /** Batch */
      batch?: {
        [key: string]: unknown
      } | null
    }
    /** RecordingIds */
    RecordingIds: {
      /** Ids */
      ids: string[]
    }
    /** Reference */
    Reference: {
      /** Id */
      id?: string | null
      /** Path */
      path: string
      /** Name */
      name?: string | null
      /**
       * Duration
       * @default 0
       */
      duration: number
      /**
       * Missing
       * @default false
       */
      missing: boolean
    }
    /** ReferenceRequest */
    ReferenceRequest: {
      /** Path */
      path: string
    }
    /** RegisterRequest */
    RegisterRequest: {
      /** Checkpoint */
      checkpoint: string
      /** Name */
      name: string
    }
    /** RegisteredLoraModel */
    RegisteredLoraModel: {
      /** Lora Model Id */
      lora_model_id: string
    }
    /**
     * RelocateProject
     * @description `location` as the list of unavailable projects names it, and where the project is now.
     */
    RelocateProject: {
      /** Location */
      location: string
      /** Folder */
      folder: string
      /**
       * Confirmed
       * @default false
       */
      confirmed: boolean
    }
    /** Removed */
    Removed: {
      /** Count */
      count: number
      /** Failed */
      failed: string[]
    }
    /** RenameLoraModel */
    RenameLoraModel: {
      /** Name */
      name: string
    }
    /** RenameProject */
    RenameProject: {
      /** Name */
      name: string
    }
    /** ResourcesResponse */
    ResourcesResponse: {
      /** Ready */
      ready: boolean
      /** Speech Ready */
      speech_ready: boolean
      /** Compute Ready */
      compute_ready: boolean
      /** Pytorch Sources */
      pytorch_sources: components['schemas']['PytorchSourceView'][]
      /** Size Gb */
      size_gb: number | null
      /** Bases */
      bases: components['schemas']['InstalledBaseView'][]
      /** Downloads */
      downloads: components['schemas']['DownloadView'][]
      /** Disk Free */
      disk_free: number
    }
    /** Run */
    Run: {
      /** Id */
      id: string
      /** Name */
      name: string
      /** Created */
      created: string
      /** Status */
      status: string
      /** Step */
      step: number
      /** Checkpoint */
      checkpoint?: string | null
      /** Run Root */
      run_root: string
      /** Project Id */
      project_id: string
      /** Max Steps */
      max_steps?: number | null
      /**
       * Training
       * @default false
       */
      training: boolean
      /**
       * Can Extend
       * @default false
       */
      can_extend: boolean
      /** Base Id */
      base_id?: string | null
      /** Base Problem */
      base_problem?:
        | string
        | {
            [key: string]: unknown
          }
        | null
    } & {
      [key: string]: unknown
    }
    /** RunList */
    RunList: {
      /** Runs */
      runs: components['schemas']['Run'][]
    }
    /**
     * SampleRequest
     * @description A checkpoint of the run (its path); the latest saved one when left out.
     */
    SampleRequest: {
      /** Checkpoint */
      checkpoint?: string | null
    }
    /** SeriesResponse */
    SeriesResponse: {
      /** Points */
      points: [number, number][]
      /** Elapsed Seconds */
      elapsed_seconds: number
      /** Tasks */
      tasks: components['schemas']['TaskView'][]
    }
    /**
     * SetAvatar
     * @description A picture and the part of it to keep, each edge a fraction of its width or height.
     */
    SetAvatar: {
      /** Path */
      path: string
      /** Left */
      left: number
      /** Top */
      top: number
      /** Width */
      width: number
      /** Height */
      height: number
    }
    /** Settings */
    Settings: {
      /** Theme */
      theme: string
      /** Accent */
      accent: string
      /** Reduce Motion */
      reduce_motion: boolean
      /** Watermark */
      watermark: boolean
      /** Download Source */
      download_source: string
      /** Download Endpoint */
      download_endpoint: string
      /** Pytorch Source */
      pytorch_source: string
      /** Api Enabled */
      api_enabled: boolean
      /** Api Port */
      api_port: number
      /** Project Root */
      project_root: string
      asr: components['schemas']['AsrChoice']
      /** Ui */
      ui: {
        [key: string]: unknown
      }
      /** Language */
      language?: string | null
      /** Generation Base */
      generation_base?: string | null
      /** Generation Model */
      generation_model?: string | null
      /**
       * Export Line Names
       * @default false
       */
      export_line_names: boolean
      /**
       * Unload After Minutes
       * @default 0
       */
      unload_after_minutes: number
    } & {
      [key: string]: unknown
    }
    /**
     * SettingsPatch
     * @description The settings to change; fields left out keep their values.
     */
    SettingsPatch: {
      /** Theme */
      theme?: ('system' | 'light' | 'dark') | null
      /** Accent */
      accent?: ('aqua' | 'pink') | null
      /** Language */
      language?: ('en' | 'zh_CN') | null
      /** Reduce Motion */
      reduce_motion?: boolean | null
      /** Watermark */
      watermark?: boolean | null
      /** Download Source */
      download_source?: ('huggingface' | 'hf_mirror' | 'modelscope' | 'custom') | null
      /** Download Endpoint */
      download_endpoint?: string | null
      /** Pytorch Source */
      pytorch_source?: string | null
      /** Api Enabled */
      api_enabled?: boolean | null
      /** Api Port */
      api_port?: number | null
      /** Project Root */
      project_root?: string | null
      /** Generation Base */
      generation_base?: string | null
      /** Generation Model */
      generation_model?: ('standard' | 'low_vram' | 'fast') | null
      /** Export Line Names */
      export_line_names?: boolean | null
      /** Unload After Minutes */
      unload_after_minutes?: (0 | 5 | 15 | 30) | null
      asr?: components['schemas']['AsrChoice'] | null
      /** Ui */
      ui?: {
        [key: string]: unknown
      } | null
      /** Tour Done */
      tour_done?: boolean | null
    }
    /** SettingsResponse */
    SettingsResponse: {
      settings: components['schemas']['Settings']
      /** Api Running */
      api_running: boolean
      /** Api Problem */
      api_problem?:
        | {
            [key: string]: unknown
          }
        | string
        | null
    }
    /** StatusResponse */
    StatusResponse: {
      /** App */
      app: string
      /** Version */
      version: string
      /** Api Version */
      api_version: number
      /** Ready */
      ready: boolean
      /** Busy */
      busy: boolean
      /** Speech Ready */
      speech_ready: boolean
      task: components['schemas']['TaskSummary'] | null
    }
    /** StorageEntry */
    StorageEntry: {
      /** Id */
      id: string
      /** Path */
      path: string
      /** Kind Id */
      kind_id: string
      /** Project */
      project:
        | string
        | {
            [key: string]: unknown
          }
      /** Bytes */
      bytes: number
      /**
       * Referenced
       * @default false
       */
      referenced: boolean
    } & {
      [key: string]: unknown
    }
    /** StorageList */
    StorageList: {
      /** Entries */
      entries: components['schemas']['StorageEntry'][]
      /** Total */
      total: number
    }
    /** TagDictionary */
    TagDictionary: {
      /** Scopes */
      scopes: components['schemas']['TagScope'][]
      /** Groups */
      groups: components['schemas']['TagGroup'][]
      /** Phrases */
      phrases: components['schemas']['TagPhrase'][]
    }
    /** TagFix */
    TagFix: {
      /** Start */
      start: number
      /** End */
      end: number
      /** Text */
      text: string
    }
    /** TagGroup */
    TagGroup: {
      /** Id */
      id: string
      /** Zh */
      zh: string
      /** En */
      en: string
      /** Subgroups */
      subgroups: components['schemas']['TagSubgroup'][]
    }
    /**
     * TagIssue
     * @description Offsets count code points; an editor working in UTF-16 converts them.
     */
    TagIssue: {
      /** Code */
      code: string
      /** Severity */
      severity: string
      /** Start */
      start: number
      /** End */
      end: number
      fix?: components['schemas']['TagFix'] | null
      /** Meta */
      meta?: {
        [key: string]: unknown
      } | null
    }
    /** TagPhrase */
    TagPhrase: {
      /** En */
      en: string
      /** Zh */
      zh: string
      /** Category */
      category: string
      /** Tier */
      tier: number
      /** Group */
      group: string | null
      /** Subgroup */
      subgroup: string | null
      /** Common */
      common: boolean
    }
    /** TagScope */
    TagScope: {
      /** Tag */
      tag: string
      /** Zh */
      zh: string
      /** En */
      en: string
    }
    /** TagSubgroup */
    TagSubgroup: {
      /** Id */
      id: string
      /** Zh */
      zh: string
      /** En */
      en: string
    }
    /** TaskList */
    TaskList: {
      /** Tasks */
      tasks: components['schemas']['TaskView'][]
    }
    /** TaskLog */
    TaskLog: {
      /** Text */
      text: string
    }
    /** TaskResponse */
    TaskResponse: {
      /** Id */
      id: string
      /** Kind */
      kind: string
      /** Status */
      status: string
      /** Step */
      step: number
      /** Total */
      total: number
      /** Progress */
      progress: number
      /** Message */
      message:
        | string
        | {
            [key: string]: unknown
          }
      /** Records */
      records?: components['schemas']['RecordSummary'][] | null
    }
    /** TaskStarted */
    TaskStarted: {
      /** Task Id */
      task_id: string
    }
    /** TaskSummary */
    TaskSummary: {
      /** Id */
      id: string
      /** Kind */
      kind: string
      /** Status */
      status: string
      /** Step */
      step: number
      /** Total */
      total: number
      /** Progress */
      progress: number
      /** Message */
      message:
        | string
        | {
            [key: string]: unknown
          }
    }
    /** TaskView */
    TaskView: {
      /** Id */
      id: string
      /** Kind */
      kind: string
      /** Status */
      status: string
      /** Created */
      created: string
      /** Ended */
      ended?: string | null
      /** Step */
      step: number
      /** Total */
      total: number
      /** Progress */
      progress: number
      /** Message */
      message:
        | string
        | {
            [key: string]: unknown
          }
      /** Project */
      project?: string | null
      /** Run */
      run?: string | null
      /** Eta Seconds */
      eta_seconds?: number | null
      /** Rate */
      rate?: number | null
      /** Preview Phase */
      preview_phase?: string | null
      /**
       * Continuing
       * @default false
       */
      continuing: boolean
    } & {
      [key: string]: unknown
    }
    /**
     * TrainAfter
     * @description The run to create and train once preprocessing completes.
     */
    TrainAfter: {
      /** Name */
      name: string
      /** Values */
      values: {
        [key: string]: unknown
      }
      /** Base */
      base?: string | null
    }
    /**
     * TranscribeRequest
     * @description Transcribe the audio of a folder into new recordings, or `materials` again. The models
     *     are the saved choice as far as it is installed, unless named here.
     */
    TranscribeRequest: {
      /** Folder */
      folder?: string | null
      /** Materials */
      materials?: string[] | null
      /** Main */
      main?: string | null
      /** Check */
      check?: string | null
      /**
       * Split
       * @default false
       */
      split: boolean
      /**
       * Download
       * @default false
       */
      download: boolean
      /**
       * Replace Edited
       * @default false
       */
      replace_edited: boolean
      /**
       * Remove Edited
       * @default []
       */
      remove_edited: string[]
    }
    /**
     * UnavailableProject
     * @description A listed project that cannot be opened.
     */
    UnavailableProject: {
      /** Location */
      location: string
      /** Root */
      root: string
      /** Id */
      id: string | null
      /** Name */
      name: string
      /** Reason */
      reason: string
      /** Error */
      error?:
        | string
        | {
            [key: string]: unknown
          }
        | null
    }
    /**
     * UnlistedProject
     * @description A project in the project folder that is not on the list.
     */
    UnlistedProject: {
      /** Id */
      id: string
      /** Name */
      name: string
      /** Root */
      root: string
    }
    /** ValidationError */
    ValidationError: {
      /** Location */
      loc: (string | number)[]
      /** Message */
      msg: string
      /** Error Type */
      type: string
      /** Input */
      input?: unknown
      /** Context */
      ctx?: Record<string, never>
    }
    /** VoiceCaptions */
    VoiceCaptions: {
      /** Captions */
      captions: string[]
    }
    /** ExportRequest */
    irodori_tts__server__routes__diagnostics__ExportRequest: {
      /** Destination */
      destination: string
      /**
       * Include Logs
       * @default false
       */
      include_logs: boolean
    }
    /** GenerateRequest */
    irodori_tts__server__routes__external__GenerateRequest: {
      /** Lora Model Id */
      lora_model_id?: string | null
      /** Voice Caption */
      voice_caption?: string | null
      /** Style Caption */
      style_caption?: string | null
      /** Seed */
      seed?: number | null
      /** Steps */
      steps?: number | null
      /** Num Steps */
      num_steps?: number | null
      /** Num Candidates */
      num_candidates?: number | null
      /** Seconds */
      seconds?: number | null
      /** Duration Scale */
      duration_scale?: number | null
      /** Cfg Text */
      cfg_text?: number | null
      /** Cfg Voice */
      cfg_voice?: number | null
      /** Cfg Style */
      cfg_style?: number | null
      /** Cfg Tag */
      cfg_tag?: number | null
      /** Cfg Speaker */
      cfg_speaker?: number | null
      /** Speaker Strength */
      speaker_strength?: number | null
      /** Trim Tail */
      trim_tail?: boolean | null
      /** Text */
      text: string
    }
    /** GenerateRequest */
    irodori_tts__server__routes__generation__GenerateRequest: {
      /** Text */
      text: string
      /** Lora Model Id */
      lora_model_id?: string | null
      settings: components['schemas']['GenerationSettings']
    }
    /** ExportRequest */
    irodori_tts__server__routes__projects__ExportRequest: {
      /** Destination */
      destination: string
    }
  }
  responses: never
  parameters: never
  requestBodies: never
  headers: never
  pathItems: never
}
export type $defs = Record<string, never>
export interface operations {
  list_tasks_v1_tasks_get: {
    parameters: {
      query?: {
        limit?: number
      }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskList']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  busy_v1_tasks_busy_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['BusyState']
        }
      }
    }
  }
  stop_current_v1_tasks_stop_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['BusyState']
        }
      }
    }
  }
  compute_v1_compute_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ComputeState']
        }
      }
    }
  }
  unload_v1_compute_unload_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ComputeState']
        }
      }
    }
  }
  detail_v1_tasks__task_id__detail_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        task_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskView']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  log_v1_tasks__task_id__log_get: {
    parameters: {
      query?: {
        tail?: number
      }
      header?: never
      path: {
        task_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskLog']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  force_stop_v1_tasks__task_id__force_stop_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        task_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  retry_v1_tasks__task_id__retry_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        task_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  environment_v1_environment_get: {
    parameters: {
      query?: {
        refresh?: boolean
      }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['EnvironmentResponse']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  storage_v1_storage_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['StorageList']
        }
      }
    }
  }
  clean_v1_storage_clean_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['CleanRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  get_settings_v1_settings_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['SettingsResponse']
        }
      }
    }
  }
  patch_settings_v1_settings_patch: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['SettingsPatch']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['SettingsResponse']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  resources_v1_resources_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ResourcesResponse']
        }
      }
    }
  }
  download_v1_resources_downloads_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['DownloadRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  import_pytorch_v1_resources_pytorch_import_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['PytorchImportRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  verify_v1_resources_verify_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
    }
  }
  repair_v1_resources_repair_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
    }
  }
  update_base_v1_resources_bases__base_id__update_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        base_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  remove_base_v1_resources_bases__base_id__delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        base_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  speech_recognition_v1_asr_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['AsrResponse']
        }
      }
    }
  }
  remove_addon_v1_asr_addons__key__delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        key: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  remove_asr_models_v1_asr_models__key__delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        key: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  import_pack_v1_model_packs_import_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['PackImportRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  export_pack_v1_model_packs_export_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['PackExportRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  list_lora_models_v1_lora_models_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['LoraModelList']
        }
      }
    }
  }
  get_lora_model_v1_lora_models__lora_model_id__get: {
    parameters: {
      query?: never
      header?: never
      path: {
        lora_model_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['LoraModel']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  delete_v1_lora_models__lora_model_id__delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        lora_model_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  rename_v1_lora_models__lora_model_id__patch: {
    parameters: {
      query?: never
      header?: never
      path: {
        lora_model_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RenameLoraModel']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['LoraModel']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  export_v1_lora_models__lora_model_id__export_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        lora_model_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ExportLoraModel']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  candidates_v1_lora_models_import_candidates_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ImportSource']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['CandidateList']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  import_one_v1_lora_models_import_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ImportLoraModel']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['LoraModel']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  sample_v1_lora_models__lora_model_id__sample_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        lora_model_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  preview_v1_lora_models__lora_model_id__preview_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        lora_model_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'audio/wav': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  lora_model_avatar_v1_lora_models__lora_model_id__avatar_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        lora_model_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'image/png': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  set_lora_model_avatar_v1_lora_models__lora_model_id__avatar_put: {
    parameters: {
      query?: never
      header?: never
      path: {
        lora_model_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['SetAvatar']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['AvatarState']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  remove_lora_model_avatar_v1_lora_models__lora_model_id__avatar_delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        lora_model_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['AvatarState']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  list_groups_v1_model_groups_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ModelGroups']
        }
      }
    }
  }
  create_group_v1_model_groups_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['GroupName']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ModelGroup']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  remove_group_v1_model_groups__group_id__delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        group_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ModelGroups']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  rename_group_v1_model_groups__group_id__patch: {
    parameters: {
      query?: never
      header?: never
      path: {
        group_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['GroupName']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ModelGroup']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  move_members_v1_model_groups_members_put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['GroupMembers']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ModelGroups']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  list_projects_v1_projects_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ProjectList']
        }
      }
    }
  }
  create_v1_projects_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['CreateProject']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Project']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  relocate_v1_projects_unavailable_relocate_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RelocateProject']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Project']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  remove_unavailable_v1_projects_unavailable_remove_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ProjectLocation']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  ignore_unlisted_v1_projects_unlisted_ignore_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ProjectIds']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  import_package_v1_projects_import_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ImportProject']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Project']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  open_projects_v1_projects_open_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['AddProjects']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ProjectList']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  get_project_v1_projects__project_id__get: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Project']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  delete_v1_projects__project_id__delete: {
    parameters: {
      query?: {
        files?: boolean
      }
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  rename_v1_projects__project_id__patch: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RenameProject']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Project']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  export_v1_projects__project_id__export_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['irodori_tts__server__routes__projects__ExportRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  import_recordings_v1_projects__project_id__materials_import_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ImportRecordings']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ImportResult']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  edit_v1_projects__project_id__materials__material_id__patch: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
        material_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['EditRecording']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Material']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  remove_v1_projects__project_id__materials_remove_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RecordingIds']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Count']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  reviewed_v1_projects__project_id__materials_reviewed_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RecordingIds']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Count']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  adopt_v1_projects__project_id__materials_adopt_check_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RecordingIds']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Count']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  include_v1_projects__project_id__materials_included_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['IncludeRecordings']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Count']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  recording_audio_v1_projects__project_id__materials__material_id__audio_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
        material_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'audio/wav': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  peaks_v1_projects__project_id__peaks_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Peaks']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  voice_captions_v1_projects__project_id__voice_captions_put: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['VoiceCaptions']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['VoiceCaptions']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  template_v1_transcript_template_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'text/csv': unknown
        }
      }
    }
  }
  transcribe_v1_projects__project_id__transcribe_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['TranscribeRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  issues_v1_projects__project_id__material_issues_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['IssueList']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  initialize_v1_projects__project_id__initialize_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['InitializeRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  image_preview_v1_images_preview_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['AvatarSource']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'image/png': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  project_avatar_v1_projects__project_id__avatar_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'image/png': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  set_project_avatar_v1_projects__project_id__avatar_put: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['SetAvatar']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['AvatarState']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  remove_project_avatar_v1_projects__project_id__avatar_delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['AvatarState']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  recommend_v1_projects__project_id__recommend_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RecommendRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  list_runs_v1_projects__project_id__runs_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['RunList']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  create_v1_projects__project_id__runs_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['CreateRun']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['CreatedRun']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  get_run_v1_projects__project_id__runs__run_id__get: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
        run_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Run']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  delete_v1_projects__project_id__runs__run_id__delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
        run_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  resume_v1_projects__project_id__runs__run_id__resume_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
        run_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  extend_v1_projects__project_id__runs__run_id__extend_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
        run_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ExtendRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  stop_v1_projects__project_id__runs__run_id__stop_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
        run_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  series_v1_projects__project_id__runs__run_id__series_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
        run_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['SeriesResponse']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  checkpoints_v1_projects__project_id__runs__run_id__checkpoints_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
        run_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['CheckpointList']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  sample_v1_projects__project_id__runs__run_id__sample_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
        run_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['SampleRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  run_file_v1_projects__project_id__runs__run_id__files__path__get: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
        run_id: string
        path: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'audio/wav': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  register_v1_projects__project_id__runs__run_id__register_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        project_id: string
        run_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RegisterRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['RegisteredLoraModel']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  parameters_v1_generation_parameters_get: {
    parameters: {
      query?: {
        lora_model_id?: string | null
      }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['GenerationSettings']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  save_parameters_v1_generation_parameters_put: {
    parameters: {
      query?: {
        lora_model_id?: string | null
      }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['GenerationSettings']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['GenerationSettings']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  reference_v1_generation_references_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ReferenceRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Reference']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  reference_audio_v1_generation_references__name__audio_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        name: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'audio/aiff': unknown
          'audio/flac': unknown
          'audio/mpeg': unknown
          'audio/ogg': unknown
          'audio/wav': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  generate_v1_generation_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['irodori_tts__server__routes__generation__GenerateRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  parse_v1_batch_parse_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ParseRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ParseResponse']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  batch_v1_generation_batch_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['BatchStart']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  history_v1_history_get: {
    parameters: {
      query?: {
        limit?: number | null
      }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HistoryList']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  delete_record_v1_history__record_id__delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        record_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  remove_records_v1_history_remove_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RecordIds']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Removed']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  record_audio_v1_history__record_id__audio_get: {
    parameters: {
      query?: {
        candidate?: number | null
      }
      header?: never
      path: {
        record_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'audio/wav': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  export_name_v1_history__record_id__export_name_get: {
    parameters: {
      query?: {
        candidate?: number
      }
      header?: never
      path: {
        record_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ExportName']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  export_record_v1_history__record_id__export_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        record_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ExportAudio']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  export_several_v1_history_export_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ExportBatch']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ExportedFiles']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  dictionary_v1_tags_dictionary_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TagDictionary']
        }
      }
    }
  }
  check_v1_tags_check_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['CheckRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['CheckResponse']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  export_v1_diagnostics_export_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['irodori_tts__server__routes__diagnostics__ExportRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ExportResponse']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  client_error_v1_diagnostics_client_error_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ClientError']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Accepted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  status_v1_status_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['StatusResponse']
        }
      }
    }
  }
  generate_v1_generate_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['irodori_tts__server__routes__external__GenerateRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  batch_v1_batch_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['BatchRequest']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskStarted']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  task_v1_tasks__task_id__get: {
    parameters: {
      query?: never
      header?: never
      path: {
        task_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskResponse']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  cancel_v1_tasks__task_id__cancel_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        task_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['TaskSummary']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  audio_v1_audio__record_id__get: {
    parameters: {
      query?: never
      header?: never
      path: {
        record_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'audio/wav': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
}
