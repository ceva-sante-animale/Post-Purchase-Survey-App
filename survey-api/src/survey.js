// Stable answer codes, the same in every market so Bloomreach reports compare.
// Keep in sync with extensions/feliway-post-purchase-survey/src/Survey.jsx (checked by the tests).
export const SURVEY_VERSION = 'eu_v1';
export const FORM_NAME = 'What motivated you to buy FELIWAY';

export const QUESTIONS = {
  motivation: [
    'spraying_marking', 'aggression_between_pets', 'multicat_tension', 'hiding_anxious',
    'fireworks_noise', 'moving_home', 'travel', 'vet_visit', 'new_pet', 'scratching', 'other',
  ],
  first_heard: [
    'vet', 'vet_staff', 'shelter', 'family_friend', 'pet_shop_staff', 'internet_search',
    'amazon', 'ai_assistant', 'facebook_instagram', 'tiktok', 'youtube', 'tv', 'other',
  ],
  pets: ['one_cat', 'one_cat_dog', 'multi_cat', 'multi_cat_dog'],
};

export const LANGUAGES = ['en', 'fr', 'de', 'es', 'it'];
