Feature: Two-factor authentication
  A user who signs in with a password can add an authenticator app (TOTP) as an
  optional second factor. It is never required. Social and OIDC sign-ins are not
  challenged, since their provider owns the second factor.

  @two-factor/enable-requires-code @api
  Scenario: Turning on two-factor needs a code from the authenticator
    Given a signed-in user who entered their password to start setup
    When they confirm with a code from the authenticator app
    Then two-factor is on for their account

  @two-factor/sign-in-challenge @api
  Scenario: A password sign-in asks for the second factor
    Given a user with two-factor on
    When they sign in with the right password
    Then they get no session until they enter a valid code

  @two-factor/backup-code @api
  Scenario: A backup code works once
    Given a user with two-factor on who lost their authenticator
    When they sign in with a backup code
    Then they get a session and the same code is refused next time

  @two-factor/disable @api
  Scenario: Turning off two-factor ends the challenge
    Given a user with two-factor on
    When they turn it off with their password
    Then their next password sign-in gets a session right away

  @two-factor/verify-page @web
  Scenario: The sign-in flow continues on the code page
    Given a user with two-factor on who entered the right password
    When they enter a code on the two-factor page
    Then they continue to where they were going

  @two-factor/settings @web
  Scenario: A password user turns two-factor on from settings
    Given a user who signs in with a password
    When they open the password settings and set up two-factor
    Then they scan a QR code, confirm with a code, and get backup codes

  @two-factor/admin-reset @api
  Scenario: An admin resets two-factor for a user who lost their authenticator
    Given a user with two-factor on who lost their authenticator and backup codes
    When a site admin resets their two-factor
    Then their next password sign-in gets a session, and the reset is in the audit log
