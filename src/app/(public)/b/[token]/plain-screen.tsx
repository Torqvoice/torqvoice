import { CalendarX } from 'lucide-react'

/** One plain sentence or two in place of the booking page, when there is nothing to book. */
export function PlainScreen({ title, body }: { title: string; body: string }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col items-center justify-center gap-3 px-6 py-8 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-muted">
        <CalendarX className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
      </span>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-muted-foreground">{body}</p>
    </main>
  )
}
