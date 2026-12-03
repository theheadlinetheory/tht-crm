#!/usr/bin/env node
// Unit tests for js/deal-industry.js — a deal's industry for the Nurture filter.
// Run: node scripts/test-deal-industry.mjs
import assert from 'node:assert/strict';
const { dealIndustry, INDUSTRIES, INDUSTRY_CHOICES, industryChoice } = await import('../js/deal-industry.js');

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL  ${name}\n        ${e.message}`); process.exitCode = 1; }
};

test('a specific stored vertical wins', () => {
  assert.equal(dealIndustry({ vertical: 'HVAC', campaignName: 'Toronto Landscaping Acquisition' }), 'HVAC');
});

test('"Other" or blank falls back to the campaign name', () => {
  const c = (campaignName) => dealIndustry({ vertical: 'Other', campaignName });
  assert.equal(c('Toronto Landscaping Acquisition'), 'Landscaping');
  assert.equal(c('AI-ark HVAC list 1 acquisition'), 'HVAC');
  assert.equal(c('Snow Removal All US Outscraper Acquisition'), 'Snow Removal');
  assert.equal(c('Holiday light installer US/CA custom list acquisition'), 'Holiday Lighting');
  assert.equal(c('Dallas/Houston/Minneapolis Cleaning Angle #2 Acquisition'), 'Cleaning');
  assert.equal(dealIndustry({ vertical: '', campaignName: 'Phoenix Lawn Care' }), 'Landscaping');
});

test('nothing to go on -> Other; every result is a listed option', () => {
  assert.equal(dealIndustry({ vertical: 'Other', campaignName: 'SMS Reply Move To CRM' }), 'Other');
  assert.equal(dealIndustry({}), 'Other');
  assert.ok(['HVAC', 'Landscaping', 'Snow Removal', 'Holiday Lighting', 'Cleaning', 'Plumbing', 'Other'].every((x) => INDUSTRIES.includes(x)));
});

test('"Other trade" pins a lead out of its campaign\'s industry; the modal shows what the filter uses', () => {
  const sunrise = { vertical: 'Other trade', campaignName: 'AI-ark Landscaping list 1 acquisition' };
  assert.equal(dealIndustry(sunrise), 'Other');
  assert.equal(industryChoice(sunrise), 'Other trade');
  assert.equal(industryChoice({ vertical: 'Other', campaignName: 'AI-ark Landscaping list 1 acquisition' }), 'Landscaping');
  assert.equal(industryChoice({ vertical: 'Other', campaignName: 'SMS Reply' }), 'Other trade');
  assert.ok(INDUSTRY_CHOICES.includes('Other trade') && !INDUSTRY_CHOICES.includes('Other'));
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
