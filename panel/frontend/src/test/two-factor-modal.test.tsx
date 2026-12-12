import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import * as OTPAuth from 'otpauth';

import TwoFactorModal from '@/pages/settings/TwoFactorModal';

const TOKEN = 'JBSWY3DPEHPK3PXP';
const totp = new OTPAuth.TOTP({ secret: TOKEN });

function setup() {
  const onConfirm = vi.fn();
  render(<TwoFactorModal open token={TOKEN} onConfirm={onConfirm} onOpenChange={() => {}} />);
  return onConfirm;
}

function submit(code: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: code } });
  fireEvent.click(screen.getAllByRole('button').filter((b) => b.classList.contains('ant-btn-primary'))[0]);
}

// Google Authenticator prints "123 456" and phone clocks drift by a step.
describe('TwoFactorModal activation code', () => {
  afterEach(cleanup);

  it('accepts a code typed with the space the app displays', () => {
    const onConfirm = setup();
    const code = totp.generate();
    submit(`${code.slice(0, 3)} ${code.slice(3)}`);
    expect(onConfirm).toHaveBeenCalledWith(true, '');
  });

  it('accepts the previous 30s step', () => {
    const onConfirm = setup();
    submit(totp.generate({ timestamp: Date.now() - 30_000 }));
    expect(onConfirm).toHaveBeenCalledWith(true, '');
  });

  it('rejects a code two steps old', () => {
    const onConfirm = setup();
    submit(totp.generate({ timestamp: Date.now() - 90_000 }));
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
