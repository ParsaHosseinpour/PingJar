import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('App', () => {
  it('renders the streamlined landing page with a single sample status card', () => {
    window.history.pushState({}, '', '/');
    render(<App />);

    expect(
      screen.getByRole('heading', { name: /know when your app goes down\. pay \$0\./i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /get started/i })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: /preview status/i })).toHaveAttribute(
      'href',
      '/status/demo',
    );
    expect(screen.getAllByLabelText(/sample status card/i)).toHaveLength(1);
    expect(screen.getByText('5-min checks')).toBeInTheDocument();
    expect(screen.getByText('Public status page')).toBeInTheDocument();
    expect(screen.getByText('Self-contained & safe')).toBeInTheDocument();
  });
});
