import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from './App';

afterEach(cleanup);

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
    expect(screen.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    expect(screen.getByRole('link', { name: 'Security' })).toHaveAttribute(
      'href',
      'https://github.com/ParsaHosseinpour/PingJar/security',
    );
    expect(screen.getByRole('link', { name: 'Source (AGPL-3.0)' })).toHaveAttribute(
      'href',
      'https://github.com/ParsaHosseinpour/PingJar',
    );
  });

  it('renders /privacy signed out with required disclosures and no cookie banner', () => {
    window.history.pushState({}, '', '/privacy');
    render(<App />);

    expect(screen.getByRole('heading', { name: 'Privacy Policy' })).toBeInTheDocument();
    expect(screen.getByText(/14 days/i)).toBeInTheDocument();
    expect(screen.getByText(/365 days/i)).toBeInTheDocument();
    expect(screen.getByText(/forage or forage check/i)).toBeInTheDocument();
    expect(screen.getByText(/no cookie consent popup is shown/i)).toBeInTheDocument();
    expect(screen.getByText(/settings → danger zone → delete account/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /github security policy/i })).toHaveAttribute(
      'href',
      'https://github.com/ParsaHosseinpour/PingJar/security',
    );
  });

  it('renders /terms signed out with acceptable use, as-is terms, and AGPL-3.0 note', () => {
    window.history.pushState({}, '', '/terms');
    render(<App />);

    expect(screen.getByRole('heading', { name: 'Terms of Service' })).toBeInTheDocument();
    expect(
      screen.getByText(/only add monitors and webhook urls for services you own/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/no uptime sla/i)).toBeInTheDocument();
    expect(screen.getByText(/paused, suspended, or removed/i)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'GNU Affero General Public License v3.0 (AGPL-3.0)' }),
    ).toHaveAttribute('href', 'https://github.com/ParsaHosseinpour/PingJar/blob/main/LICENSE');
  });
});
