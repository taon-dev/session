import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { MatRippleModule } from '@angular/material/core';
import { Translation } from '@taon-dev/i18n/src';
import { Taon } from 'taon/src';

const t = Translation.for(Taon.__FILE_RELATIVE_PATH, Taon.LANG_IMPORT_MAP);

@Component({
  selector: 'apple-login-register-button',
  standalone: true,
  imports: [CommonModule, MatRippleModule],
  templateUrl: './apple-login-register-button.component.html',
})
export class AppleLoginRegisterButtonComponent {
  t = t.for(this);

  @Input() disabled = false;

  @Output() appleSignIn = new EventEmitter<void>();

  onClick() {
    if (!this.disabled) {
      this.appleSignIn.emit();
    }
  }
}
