"""The BEMF tab: values for a motor, a supply and a current, and the way into the Config tab."""
import pytest


@pytest.fixture
def env(make_env):
    return make_env('STEP800').open().connect()


def test_values_are_calculated_without_a_board(make_env):
    page = make_env('STEP800').open(expand=False).page
    page.goto(page.url.split('#')[0] + '#bemf')
    page.wait_for_selector('#bemf-table td')
    cells = page.locator('#bemf-table td').all_inner_texts()
    assert len(cells) == 8 and all(c.isdigit() for c in cells)
    assert page.locator('#bemf-apply').is_disabled()
    assert 'provisional' in page.locator('#bemf-tag').inner_text()


def test_a_request_that_makes_no_sense_says_why(env):
    page = env.page
    page.goto(page.url.split('#')[0] + '#bemf')
    page.fill('#bemf-run', '5')
    assert 'at most the rated' in page.locator('#bemf-error').inner_text()
    assert page.locator('#bemf-result').is_hidden()


def test_to_config_writes_edited_values(env):
    page = env.page
    page.goto(page.url.split('#')[0] + '#bemf')
    page.wait_for_selector('#bemf-table td')
    run, hold, slope = page.locator('#bemf-table td').all_inner_texts()[0], page.locator('#bemf-table td').all_inner_texts()[3], page.locator('#bemf-table td').all_inner_texts()[5]
    page.click('#bemf-apply')
    page.goto(page.url.split('#')[0] + '#config')
    assert page.input_value('#f-voltage-KVAL_RUN-0') == run
    assert page.input_value('#f-voltage-KVAL_HOLD-0') == hold
    assert page.input_value('#f-voltage-ST_SLP-0') == slope
