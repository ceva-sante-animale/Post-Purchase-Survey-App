import '@shopify/ui-extensions/preact';
import {render} from 'preact';
import {useEffect, useState} from 'preact/hooks';

export default function extension() {
  render(<Survey />, document.body);
}

// Stable answer codes (same in every market). Labels come from /locales.
// Keep in sync with survey-api/src/survey.js (checked by the survey API tests).
const QUESTIONS = {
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
const ORDER = ['motivation', 'first_heard', 'pets'];

function Survey() {
  const t = (key) => shopify.i18n.translate(key);
  const [answers, setAnswers] = useState({});
  const [status, setStatus] = useState('loading'); // loading | open | sending | done | error | hidden

  const apiUrl = shopify.settings.value?.api_url;
  const orderId = shopify.orderConfirmation.value?.order?.id;
  const enabled = Boolean(orderId && /^https:\/\/\S+\/survey$/.test(apiUrl || ''));
  const storageKey = `feliway_survey_${orderId}`;

  // Show the survey once per order in this browser; the survey API also refuses a second answer.
  useEffect(() => {
    if (!enabled) return;
    shopify.storage.read(storageKey).then(
      (done) => setStatus(done ? 'hidden' : 'open'),
      () => setStatus('open'),
    );
  }, [enabled, storageKey]);

  if (!enabled || status === 'loading' || status === 'hidden') return null;
  if (status === 'done') {
    return <s-banner tone="success" heading={t('thanks_heading')}>{t('thanks_body')}</s-banner>;
  }

  const complete = ORDER.every((q) => answers[q]);

  async function submit() {
    setStatus('sending');
    try {
      const token = await shopify.sessionToken.get();
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`},
        body: JSON.stringify({
          order_id: orderId,
          language: shopify.localization.language.value?.isoCode || null,
          answers,
        }),
      });
      // 409: this order already has answers (another tab or device).
      if (!res.ok && res.status !== 409) throw new Error(`survey API ${res.status}`);
      await shopify.storage.write(storageKey, true).catch(() => {});
      setStatus('done');
    } catch (error) {
      console.error(error);
      setStatus('error');
    }
  }

  return (
    <s-section heading={t('heading')}>
      <s-stack gap="base">
        <s-text>{t('intro')}</s-text>
        {ORDER.map((q) => (
          <s-choice-list
            key={q}
            label={t(`${q}.label`)}
            name={q}
            disabled={status === 'sending'}
            onChange={(event) => {
              const value = event.currentTarget.values?.[0];
              setAnswers((current) => ({...current, [q]: value}));
            }}
          >
            {QUESTIONS[q].map((code) => (
              <s-choice key={code} value={code}>{t(`${q}.options.${code}`)}</s-choice>
            ))}
          </s-choice-list>
        ))}
        <s-button variant="primary" disabled={!complete} loading={status === 'sending'} onClick={submit}>
          {t('submit')}
        </s-button>
        {status === 'error' && <s-text tone="critical">{t('error')}</s-text>}
      </s-stack>
    </s-section>
  );
}
