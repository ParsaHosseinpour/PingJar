import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';

interface PlaceholderPageProps {
  title: string;
  milestone: string;
  description: string;
}

export function PlaceholderPage({ title, milestone, description }: PlaceholderPageProps) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-6 py-12">
      <section className="jar-card w-full max-w-md p-6">
        <div className="flex items-center gap-2.5">
          <BrandMark className="h-7 w-7" />
          <span className="rounded-full border border-ink bg-sunken px-2.5 py-0.5 font-mono text-xs font-medium">
            {milestone}
          </span>
        </div>
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink">{title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">{description}</p>
        <Link to="/" className="jar-button mt-6 bg-surface px-4 py-2 text-sm text-ink">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to home
        </Link>
      </section>
    </main>
  );
}
