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
    assert page.locator('#bemf-apply').is_enabled()
    page.click('#bemf-apply')
    assert 'No configuration is loaded' in page.locator('#bemf-apply-note').inner_text()
    assert page.locator('#bemf-load').is_visible()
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


def test_to_config_before_loading_waits_for_the_file(make_env):
    page = make_env('STEP800').open(expand=False).page
    page.goto(page.url.split('#')[0] + '#bemf')
    page.wait_for_selector('#bemf-table td')
    cells = page.locator('#bemf-table td').all_inner_texts()
    page.click('#bemf-apply')
    import pathlib
    cfg = pathlib.Path(__file__).parent / 'fixtures' / 'real' / 'STEP800_sd_ok.json'
    page.set_input_files('#file-input', str(cfg))
    page.wait_for_function("document.getElementById('bemf-apply-note').textContent.includes('Written into the Config tab')")
    page.goto(page.url.split('#')[0] + '#config')
    assert page.input_value('#f-voltage-KVAL_RUN-0') == cells[0]


def test_the_plot_has_both_axes(make_env):
    page = make_env('STEP800').open(expand=False).page
    page.goto(page.url.split('#')[0] + '#bemf')
    page.wait_for_selector('.bemf-plot text')
    texts = page.locator('.bemf-plot text').all_text_contents()
    assert 'Speed [step/s]' in texts and 'Current [% of target]' in texts and '0' in texts and '100 %' in texts
