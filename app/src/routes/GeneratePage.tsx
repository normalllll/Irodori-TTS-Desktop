import { ChevronDown16Regular, Play20Filled } from '@fluentui/react-icons'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { EXAMPLE_TEXT } from '@/features/tag-editor/example'
import { TagEditor } from '@/features/tag-editor/TagEditor'

export function GeneratePage() {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [blocked, setBlocked] = useState(false)

  return (
    <div className="flex h-full min-h-[480px] min-w-0 gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-3.5">
        <header className="flex flex-wrap items-center gap-4">
          <h1 className="m-0 truncate text-[26px] leading-9 font-black">
            {t('app_shell.nav_generate')}
          </h1>
          {/* The voice picker; it opens nothing yet. */}
          <button
            type="button"
            aria-label={t('tag_editor.voice')}
            className="flex h-11 items-center gap-2.5 rounded-pill border-0 bg-surface pr-3.5 pl-1.5 shadow-pill"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-pink text-[13px] font-extrabold text-white">
              Y
            </span>
            <span className="flex flex-col items-start">
              <span className="text-sm font-bold text-fg">yui · 日常对话</span>
              <span className="text-[11.5px] font-medium text-muted">v5 Small</span>
            </span>
            <ChevronDown16Regular aria-hidden className="text-muted" />
          </button>
          <span className="flex-1" />
          <span className="text-xs font-medium text-muted">{t('tag_editor.shortcut')}</span>
        </header>

        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel bg-surface shadow-panel">
          <TagEditor
            value={text}
            onChange={setText}
            onIssuesChange={(_issues, hasErrors) => setBlocked(hasErrors)}
            footer={
              <div className="flex shrink-0 items-center gap-2.5 pt-3.5 pr-4 pb-4 pl-5">
                <Button onClick={() => setText(EXAMPLE_TEXT)}>
                  {t('tag_editor.fill_example')}
                </Button>
                <Button onClick={() => setText('')}>{t('tag_editor.clear')}</Button>
                <span className="flex-1" />
                <button
                  type="button"
                  disabled={blocked || !text.trim()}
                  className="flex h-[52px] items-center gap-3 rounded-pill border-0 bg-accent pr-[26px] pl-2 text-[17px] font-extrabold text-white shadow-[0_6px_16px_rgba(39,183,237,0.35)] disabled:opacity-50 disabled:shadow-none"
                >
                  <span className="flex size-[38px] items-center justify-center rounded-full bg-white/25">
                    <Play20Filled aria-hidden />
                  </span>
                  {t('tag_editor.generate')}
                </button>
              </div>
            }
          />
        </section>

        {/* The output section goes here. */}
        <div aria-hidden className="h-[206px] shrink-0" />
      </div>
      {/* The right-hand column goes here: 316px of panels and a 24px margin to the window edge. */}
      <div aria-hidden className="w-[324px] shrink-0" />
    </div>
  )
}
