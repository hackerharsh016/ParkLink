import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { IotDemoPage } from '../IotDemoPage';

describe('IotDemoPage (SRS UI-01, UI-02)', () => {
  it('prominently displays the mock label and performs zero network calls when adding a mock device', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const user = userEvent.setup();

    render(<IotDemoPage />);

    expect(screen.getAllByText(/Demo UI — integration not connected/i).length).toBeGreaterThanOrEqual(2);

    await user.click(screen.getByRole('button', { name: /Add Device \(Mock Wizard\)/i }));
    await user.type(screen.getByPlaceholderText(/Lane Sensor Concept C/i), 'Test Mock Sensor');
    await user.type(
      screen.getByPlaceholderText(/mqtt:\/\/example-invalid\.local\/demo-topic/i),
      'mqtt://example-invalid.local/test'
    );
    await user.click(screen.getByRole('button', { name: /Add to Local Mock List/i }));

    expect(screen.getByText('Test Mock Sensor')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockRestore();
  });
});
