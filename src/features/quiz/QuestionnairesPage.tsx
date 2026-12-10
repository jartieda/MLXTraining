import { Link } from 'react-router'
import { useTranslation } from 'react-i18next'
import { LAB_CARD } from '@/features/lab/labStyles'

const QUIZ_LINKS = [
  { to: '/quiz?phase=pre', label: 'quiz.title.pre' },
  { to: '/project-xai', label: 'flow.project' },
  { to: '/quiz?phase=post', label: 'quiz.title.post' },
] as const

export function QuestionnairesPage() {
  const { t } = useTranslation('home')

  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-center gap-3">
        <img src="/icons/exam-list.png" alt="" aria-hidden="true" className="size-10 shrink-0 object-contain sm:size-16" />
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-2xl sm:text-3xl">{t('questionnaires.title')}</h1>
          <p className="max-w-prose text-sm text-ink-muted">{t('questionnaires.intro')}</p>
        </div>
      </header>

      <div className="grid gap-3 md:grid-cols-3">
        {QUIZ_LINKS.map(({ to, label }) => (
          <Link
            key={to}
            to={to}
            className={`${LAB_CARD} flex min-h-touch items-center font-medium text-blue-ink no-underline hover:bg-surface-sunken`}
          >
            {t(label)}
          </Link>
        ))}
      </div>
    </div>
  )
}
