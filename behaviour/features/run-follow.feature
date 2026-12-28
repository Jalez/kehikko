@world:follows
Feature: Follow a single child start

  @UC-SPACE-4
  Scenario: A busy space hands off one implementation
    Given I follow one child start
    When an older session reports and the child sends progress and its patch
    Then only the current handoff wakes me and survives restart until acknowledged

  @UC-SPACE-4
  Scenario: A decision and a quiet exit
    Given I follow one child start
    When the child needs a decision twice in the same wait and exits quietly
    Then I see one decision and one silent exit

  @UC-SPACE-4
  Scenario: Control delivery independently of other starts
    Given I follow one child start
    Then pause holds an objective handoff and cancel and stop prevent delivery

  @UC-SPACE-4
  Scenario: The parent is away when its child finishes
    Given I follow one child start
    Then a failed wake retries on return and a stored wake never repeats

  @UC-SPACE-4
  Scenario: A nested parent receives many handoffs at once
    Then long child session names fit in separate durable wakes and paused acknowledgements stick

  @UC-SPACE-4
  Scenario: Two coordinators ask an idle parent while another worker waits for permission
    Then direct questions survive provider absence with active, consumed and absent report watches
    And uncertain dispatch, a stop or a pause prevents replay

  @UC-SPACE-4
  Scenario: Only a confirmed rejection releases a delivery
    Then a claim excludes concurrent readers and survives restart without implying acknowledgement

  @UC-SPACE-4
  Scenario: The parent follows a child that also triggers a permission wake
    Given I follow one child start
    When the child asks to stage one file
    Then only the follow reminder reaches the parent

  @UC-SPACE-4
  Scenario: The child resumes after I answer its permission prompt
    Given I follow one child start
    And the child asks to stage one file
    When the child goes back to work
    Then no permission reminder survives restart

  @UC-SPACE-4
  Scenario: The child finishes before the permission reminder goes out
    Given I follow one child start
    And the child asks to stage one file
    When the child finishes without a report
    Then only the quiet exit remains

  @UC-SPACE-4
  Scenario: A push replaces a staging prompt on the same Inbox line
    Given I follow one child start
    And the child asks to stage one file
    When the same line asks to push instead
    Then the parent sees only the new prompt once and directs me to the child

  @UC-SPACE-4
  Scenario: Unread reports stay available without calling their sender back
    Then only the question and the note to a still open run trigger reminders

  @UC-SPACE-4
  Scenario: Confirmed report delivery and permission batching
    Given I follow one child start
    Then a shown handoff stays readable without another wake
    And fresh permission prompts never inherit an older batch deadline
    And overflow watches stay open for the next digest
