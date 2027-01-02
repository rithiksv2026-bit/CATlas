import {describe, expect, it} from 'vitest';
import {isSignInPage} from '../extension/src/messages.js';

describe('Pages that may receive a saved login', () => {
  it.each(['https://vtopcc.vit.ac.in/vtop/login', 'https://vtopcc.vit.ac.in/vtop/login/error', 'https://lms.vit.ac.in/login/index.php?loginredirect=1', 'https://vitolcc1.vit.ac.in/login/'])('allows %s', url => {
    expect(isSignInPage(url)).toBe(true);
  });
  it.each(['https://lms.vit.ac.in/pluginfile.php/12/mod_resource/content/1/login/index.php', 'https://lms.vit.ac.in/mod/page/view.php?id=/login/index.php',
    'https://vtopcc.vit.ac.in/vtop/loginhelp', 'http://lms.vit.ac.in/login/index.php', 'https://lms.vit.ac.in.example.com/login/index.php', 'https://vtopcc.vit.ac.in/login/index.php'])('refuses %s', url => {
    expect(isSignInPage(url)).toBe(false);
  });
});
