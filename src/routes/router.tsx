import { lazy } from 'react'
import { createBrowserRouter } from 'react-router'
import { AppShell } from './AppShell'
import { Landing } from './Landing'
import { LabRedirect } from './LabRedirect'
import { NotFound } from './NotFound'

/**
 * T034 — the route table.
 *
 * Every route below the shell is `lazy`, and that is a budget decision rather
 * than a style one: the lab route pulls in TensorFlow.js and the lessons route
 * pulls in the seven modules' text, and SC-008 gives the *first* route three
 * seconds on a mid-range phone. Splitting here is what keeps the landing page
 * from paying for either.
 *
 * The one non-lazy pair is the shell and the landing page, since they are on
 * every first paint by definition.
 *
 */

const Projects = lazy(() =>
  import('@/features/projects/ProjectsPage').then((m) => ({ default: m.ProjectsPage })),
)
const Lab = lazy(() => import('@/features/capture/LabPage').then((m) => ({ default: m.LabPage })))
const LlmLab = lazy(() =>
  import('@/features/llmLab/LlmLabPage').then((m) => ({ default: m.LlmLabPage })),
)
const LlmBench = lazy(() =>
  import('@/features/llmBench/LlmBenchPage').then((m) => ({ default: m.LlmBenchPage })),
)
const Quiz = lazy(() => import('@/features/quiz/QuizPage').then((m) => ({ default: m.QuizPage })))
const Questionnaires = lazy(() =>
  import('@/features/quiz/QuestionnairesPage').then((m) => ({ default: m.QuestionnairesPage })),
)
const ProjectQuestions = lazy(() =>
  import('@/features/quiz/ProjectQuestions').then((m) => ({ default: m.ProjectQuestions })),
)
const Lessons = lazy(() =>
  import('@/features/lessons/LessonsPage').then((m) => ({ default: m.LessonsPage })),
)
export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <Landing /> },

      { path: 'projects', element: <Projects /> },
      { path: 'projects/:projectId', element: <Projects /> },
      // Each lab owns everything below its path (tabs, challenges, a project's id), so
      // moving between them is a navigation rather than a state change inside the page:
      // «atrás», reloads and shared links all land on the same screen. The bare paths
      // are the old URLs and are redirected to /tools.
      { path: 'lab', element: <LabRedirect base="/lab" /> },
      { path: 'lab/*', element: <Lab /> },
      { path: 'lab-llm', element: <LabRedirect base="/lab-llm" /> },
      { path: 'lab-llm/*', element: <LlmLab /> },
      // Unlinked on purpose: a device benchmark reachable only by knowing the path.
      { path: 'bench-llm', element: <LlmBench /> },
      { path: 'questionnaires', element: <Questionnaires /> },
      { path: 'project-xai', element: <ProjectQuestions /> },
      // Initial and final questionnaires. No account is needed to save results on device.
      { path: 'quiz', element: <Quiz /> },
      { path: 'lessons', element: <Lessons /> },
      { path: 'lessons/:moduleId', element: <Lessons /> },

      { path: '*', element: <NotFound /> },
    ],
  },
])
