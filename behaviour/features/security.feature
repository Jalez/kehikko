@world:kehikot
Feature: Who the app answers
  The app runs on my machine, where any program and any page in a browser can reach it. It answers my own page, the programs I started and the modules I installed, each only as far as it may: a program without the launch secret gets nothing, only my page changes what is mine to change, a module gets what it declared, and nothing reaches outside where it may.

  @UC-SEC-1
  Scenario: A module keeps its session when I open its terminal
    When my page asks where to open module frames
    Then frames keep their own ports and programs keep their stable addresses

  @UC-SEC-1
  Scenario: A program without the launch secret is refused
    Given the app holds every caller to its launch
    When a program without the launch secret asks the app’s door for its tools
    Then it is refused, and told how to reconnect
    And it cannot read my projects either
    And it cannot change anything, though it says it is my page
    When the same program carries the launch secret
    Then the door answers it, and so does the list of my projects
    And anyone may still ask whether the app is up

  @UC-SEC-1
  Scenario: Out of the box, a program without the launch secret is refused
    When a program without the launch secret asks the app’s door for its tools
    Then it is refused, and told how to reconnect
    And it cannot read my projects either
    When the same program carries the launch secret
    Then the door answers it, and so does the list of my projects

  @UC-SEC-1
  Scenario Outline: Asking whether my <kind> pass is mine needs the launch secret too
    Given the app holds every caller to its launch
    When a program without the launch secret asks the app whether a <kind> pass is mine
    Then it is refused for want of the launch key
    When the same program asks it with the launch secret
    Then the app answers that the invented pass proves nothing

    Examples:
      | kind     |
      | settings |
      | press    |

  @UC-SEC-1
  Scenario: An unkeyed server call is refused without asking me to update the module
    Given my Inbox holds a launch warning from an older host
    When I restart with the current host
    Then my Inbox has no launch warning
    Given a module whose server calls without the launch secret
    When its server asks the app something
    Then it is refused, and told it carried no launch key
    And my Inbox has no launch warning
    When it is started again by the app, with the launch secret
    And its server asks the app something
    Then it is let past the launch

  @UC-SEC-2
  Scenario Outline: Only my page changes <what>
    Given the app holds every caller to its launch
    When another site, a module’s page and a program each send a change to <path>
    Then each is refused, and told nothing was done
    When my page sends the same change to <path>
    Then it is not refused as coming from somewhere else

    Examples:
      | what                                       | path                         |
      | my settings                                | /host/settings               |
      | the limits on agents starting work         | /host/orchestrator/settings  |
      | a module’s settings                        | /host/module-settings/set    |
      | what a space is finished as                | /host/spaces/finish          |
      | a space’s worktree                         | /host/spaces/checkout        |
      | the Inbox                                  | /host/inbox/act              |
      | the trackers a project reads               | /host/trackers               |
      | which modules are installed                | /host/uninstall              |
      | whether a module runs                      | /host/restart-module         |
      | the code a module’s page is framed with    | /host/frame-code             |

  @UC-SEC-3
  Scenario: A module is refused what its manifest did not ask for
    Given a module that declared only that it sends messages
    And a module that declared that it reads the app’s traffic
    When Alpha’s server asks the app for its record of traffic
    Then Alpha is refused, and told its manifest does not ask for it
    When Beta’s server asks the app for its record of traffic
    Then Beta is answered

  @UC-SEC-3
  Scenario: Concurrent grant checks share a fresh manifest after a failed read
    Given a module that declared only that it sends messages
    When two grant checks retry together after Alpha’s manifest was unavailable
    Then Alpha can send messages but still cannot read traffic

  @UC-SEC-4
  Scenario Outline: A folder outside my home and my projects is not listed, reached through <how>
    Given a folder outside my home and my projects, reached through <how>
    When my page asks to list that folder
    Then it is refused, and nothing in it is named
    When my page asks to list my home
    Then it is listed

    Examples:
      | how                   |
      | its-own-path          |
      | dots                  |
      | a-link                |
      | a-sibling-named-alike |

  @UC-SEC-4
  Scenario Outline: Release notes are read for a release, never for a path dressed as one
    When my page asks for the release notes of "<repository>" at "<tag>"
    Then it is refused before anything is asked of GitHub

    Examples:
      | repository        | tag       |
      | ../../etc         | v1.0.0    |
      | Jalez/kehikko     | ../../x   |
      | someone/else      | v1.0.0    |

  @UC-SEC-4
  Scenario Outline: Nobody speaks in the Inbox in the app’s own name, however it is spelled
    When my page reports an Inbox list for the module "<spelling>"
    Then the list is refused as the app’s own
    And the Inbox holds nothing said in the app’s name

    Examples:
      | spelling            |
      | kehikko             |
      | kehikko.modules     |
      | kehikko.evil        |
      | Kehikko.Modules     |
      | KEHIKKO             |
      | kehikko.%6dodules   |
      | %6behikko.modules   |
      | %256behikko.modules |

  @UC-SEC-5
  Scenario: A module’s address reaches only that module
    Given Alpha is registered where another module, Beta, answers
    When a program calls Alpha’s door through the app
    Then it is told something else answers there, and nothing is sent
    When a program calls Beta’s door through the app
    Then Beta is reached
