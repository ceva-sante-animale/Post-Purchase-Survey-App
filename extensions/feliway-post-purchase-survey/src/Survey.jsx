import '@shopify/ui-extensions/preact';
import {render} from 'preact';
import {useEffect, useState} from 'preact/hooks';

export default function extension() {
  render(<Survey />, document.body);
}

// Stable answer codes (same in every market). Labels come from /locales.
// Keep these codes identical across markets so Bloomreach reports can be compared.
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
const SURVEY_VERSION = 'eu_v1';

function Survey() {
  const t = (key) => shopify.i18n.translate(key);
  const [answers, setAnswers] = useState({});
  const [status, setStatus] = useState('loading'); // loading | open | sending | done | error | hidden

  // Show the survey only once per order (Storage API persists in the buyer's browser).
  const orderId = shopify.orderConfirmation?.value?.order?.id;
  const storageKey = `feliway_survey_${orderId}`;
  useEffect(() => {
    shopify.storage.read(storageKey).then((done) => setStatus(done ? 'hidden' : 'open'));
  }, []);

  if (status === 'loading' || status === 'hidden') return null;
  if (status === 'done') return <s-banner tone="success" heading={t('thanks_heading')}>{t('thanks_body')}</s-banner>;

  const complete = ORDER.every((q) => answers[q]);

  async function submit() {
    setStatus('sending');
    try {
      const settings = shopify.settings.value || {};
      const token = await shopify.sessionToken.get(); // verified by the relay
      const confirmation = shopify.orderConfirmation.value;
      const lines = (shopify.lines?.value || []).map((l) => ({
        title: l.merchandise?.title, sku: l.merchandise?.sku, product_id: l.merchandise?.product?.id, quantity: l.quantity,
      }));
      const body = {
        survey_version: SURVEY_VERSION,
        market: settings.market || '',
        language: shopify.localization?.language?.value?.isoCode || '',
        order_id: confirmation?.order?.id,
        order_number: confirmation?.number,
        is_first_order: confirmation?.isFirstOrder ?? null,
        email: shopify.buyerIdentity?.email?.value || null, // needs protected customer data access
        products: lines,
        answers, // {motivation, first_heard, pets} as codes
      };
      const res = await fetch(settings.relay_url, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`},
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`relay ${res.status}`);
      await shopify.storage.write(storageKey, true);
      setStatus('done');
    } catch (e) {
      console.error(e);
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
            onChange={(e) => {
              const value = e.currentTarget.values?.[0];
              setAnswers((a) => ({...a, [q]: value}));
            }}
          >
            {QUESTIONS[q].map((code) => (
              <s-choice key={code} value={code}>{t(`${q}.options.${code}`)}</s-choice>
            ))}
          </s-choice-list>
        ))}
        <s-button variant="primary" disabled={!complete || status === 'sending'} loading={status === 'sending'} onClick={submit}>
          {t('submit')}
        </s-button>
        {status === 'error' && <s-text tone="critical">{t('error')}</s-text>}
      </s-stack>
    </s-section>
  );
}
