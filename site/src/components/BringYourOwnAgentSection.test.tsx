import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BringYourOwnAgentSection } from './BringYourOwnAgentSection.tsx';

describe('BringYourOwnAgentSection (Task 4)', () => {
  it('renders copyable setups for Claude Code, Gemini CLI, and Codex plus the shared prompt with offline fallback', () => {
    render(
      <BringYourOwnAgentSection
        ensName="bench402.eth"
        pinnedBase="8354774b399a10b85958f195bffe9b5774083665"
        mcpEndpoint="https://judge.bench402.dev/mcp"
        challengeRepoUrl="https://github.com/kronzter/bench402"
      />,
    );

    expect(screen.getByRole('tab', { name: 'Claude Code' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Gemini CLI' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Codex' })).toBeInTheDocument();

    expect(screen.getByText(/https:\/\/judge\.bench402\.dev\/mcp/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Gemini CLI' }));
    expect(screen.getByText(/mcpServers/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Codex' }));
    expect(screen.getByText(/\[mcp_servers\.bench402\]/i)).toBeInTheDocument();

    const promptBlock = screen.getByTestId('byoa-shared-prompt');
    expect(promptBlock).toHaveTextContent('bench402.eth');
    expect(promptBlock).toHaveTextContent('ble.adv');
    expect(promptBlock).toHaveTextContent('8354774b399a10b85958f195bffe9b5774083665');
    expect(promptBlock).toHaveTextContent(/offline/i);
    expect(promptBlock).toHaveTextContent(/resume prompt/i);
  });
});
