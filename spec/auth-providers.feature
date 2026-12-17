Feature: Auth providers
  Admins configure social/OIDC login providers. Configz exposes only enabled,
  minimal provider metadata; admin reads mask the client secret. The free plan
  caps the provider count.

  @auth-providers/public-enabled-only @api
  Scenario: The public list shows only enabled providers
    Given a mix of enabled and disabled providers
    When configz is requested
    Then only enabled providers are returned

  @auth-providers/public-no-secret @api
  Scenario: The public list never exposes secrets
    Given a configured provider
    When configz is requested
    Then no management credentials or client secret are included

  @auth-providers/metadata @api
  Scenario: Providers carry display name and icon
    Given a known provider
    When configz is requested
    Then its display name and icon come from provider metadata

  @auth-providers/oidc-fallback @api
  Scenario: Unknown OIDC providers fall back to their id
    Given an unknown OIDC provider
    When configz is requested
    Then the providerId is used as name and icon

  @auth-providers/live-reload @api
  Scenario: A provider saved by an admin works without a restart
    Given a running server
    When an admin adds, changes or removes a sign-in provider
    Then the next sign-in with it uses the saved settings

  @auth-providers/button-custom @api
  Scenario: An admin customizes a provider's sign-in button
    Given a configured provider
    When an admin saves a button name and an http(s) icon URL for it
    Then the sign-in button shows that name and icon
    And saving them empty restores the provider's own name and icon

  @auth-providers/button-custom-admin @web
  Scenario: The provider drawer edits the button name and icon
    Given an admin editing a provider
    When they enter a button name and icon URL and save
    Then both are sent with the provider

  @auth-providers/button-custom-icon @web
  Scenario: A custom icon replaces the provider's icon on the button
    Given a provider with a custom icon URL
    When the sign-in button renders
    Then it shows that image in place of the provider's icon

  @auth-providers/sso-sign-up @api
  Scenario: A provider can let new users register when registration is closed
    Given registration is closed or invite-only
    When someone without an account signs in through a provider that allows sign-up
    Then their account is created
    And a provider that does not allow it still requires an invitation

  @auth-providers/sso-sign-up-admin @web
  Scenario: The provider drawer turns sign-up through a provider on
    Given an admin editing a provider
    When they turn on letting new users sign up with it and save
    Then the setting is sent with the provider

  @auth-providers/keep-masked-secret @api
  Scenario: Editing a provider without retyping its secret keeps the secret
    Given a provider with a stored client secret
    When an admin saves it again with the masked secret the form showed
    Then the stored secret is unchanged
    And a newly typed secret still replaces it

  @auth-providers/admin-only @api
  Scenario: Only admins manage providers
    Given a non-admin user
    When they call the admin providers API
    Then the API responds 403

  @auth-providers/admin-list-all @api
  Scenario: Admins see all providers including disabled
    Given enabled and disabled providers
    When an admin lists them
    Then all configs are returned

  @auth-providers/management-admin-only @api
  Scenario: Anonymous callers cannot read provider management data
    Given configured providers
    When the management API is requested without authentication
    Then the API responds 401

  @auth-providers/mask-secret @api
  Scenario: Admin reads mask the client secret
    Given a provider with a client secret
    When an admin reads it
    Then only the last four characters are visible

  @auth-providers/mask-short-secret @api
  Scenario: Short secrets are fully masked
    Given a provider with a short secret
    When an admin reads it
    Then the secret is entirely masked

  @auth-providers/create-builtin @api
  Scenario: Admins create a built-in provider
    Given an admin
    When they create a built-in provider
    Then it is created with its secret masked in the response

  @auth-providers/create-oidc @api
  Scenario: Admins create an OIDC provider
    Given an admin
    When they create an OIDC provider with a discovery URL
    Then it is created

  @auth-providers/unlimited-entitlement @api
  Scenario: The unlimited entitlement lifts the cap
    Given the social_login_unlimited entitlement
    When an admin creates additional providers
    Then they are allowed

  @auth-providers/update-not-limited @api
  Scenario: Updating the only provider is not capped
    Given a single provider on the free plan
    When an admin updates it
    Then the free limit does not block the update

  @auth-providers/update @api
  Scenario: Admins update a provider
    Given an existing provider
    When an admin PUTs it again
    Then it is updated

  @auth-providers/unknown-builtin @api
  Scenario: Unknown built-in ids are rejected
    Given an admin
    When they create an unknown built-in provider id
    Then the API responds 400

  @auth-providers/oidc-missing-discovery @api
  Scenario: OIDC without a discovery URL is rejected
    Given an admin
    When they create an OIDC provider with no discoveryUrl
    Then the API responds 400

  @auth-providers/oidc-avatar @api
  Scenario: An OIDC sign-in brings the profile picture along
    Given an OIDC provider that sends a picture claim
    When a user signs in with it, including one who signed up before or links it by email
    Then their avatar is set to that picture when they have none or it came from that provider before
    And an avatar they uploaded to ZPan is kept

  @auth-providers/email-collapsed @web
  Scenario: Many providers fold the email form
    Given more than three enabled sign-in providers
    When a visitor opens sign-in, even before the site config has loaded
    Then the email form is folded behind "Sign in with email"
    And choosing it opens the form
