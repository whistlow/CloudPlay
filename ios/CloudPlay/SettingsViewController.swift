import UIKit

/// One row of the settings screen, read from settings.json (made from the Android app's
/// settings screen, without the Android-only options).
struct SettingItem {
    let key: String
    let title: String
    let summary: String?
    let type: String          // list, switch, number, text, action, info
    let titles: [String]
    let values: [String]
    let minValue: Int
    let maxValue: Int
    let step: Int
    let dynamic: String?
}

struct SettingSection {
    let title: String
    let items: [SettingItem]
}

enum SettingsData {
    static func load() -> [SettingSection] {
        guard let url = Bundle.main.url(forResource: "settings", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let raw = (try? JSONSerialization.jsonObject(with: data, options: [])) as? [[String: Any]] else { return [] }
        return raw.map { (sec: [String: Any]) -> SettingSection in
            let rows = (sec["items"] as? [[String: Any]]) ?? []
            let items = rows.map { (i: [String: Any]) -> SettingItem in
                SettingItem(key: i["key"] as? String ?? "",
                            title: i["title"] as? String ?? "",
                            summary: i["summary"] as? String,
                            type: i["type"] as? String ?? "info",
                            titles: i["titles"] as? [String] ?? [],
                            values: i["values"] as? [String] ?? [],
                            minValue: i["min"] as? Int ?? 0,
                            maxValue: i["max"] as? Int ?? 100,
                            step: i["step"] as? Int ?? 1,
                            dynamic: i["dynamic"] as? String)
            }
            return SettingSection(title: sec["title"] as? String ?? "", items: items)
        }
    }

    /// "WestUS2" -> "West US 2", the same as the page's own naming.
    static func regionName(_ r: String) -> String {
        var s = r.replacingOccurrences(of: "([a-z])([A-Z0-9])", with: "$1 $2", options: .regularExpression)
        s = s.replacingOccurrences(of: "([A-Z])([0-9])", with: "$1 $2", options: .regularExpression)
        return s
    }
}

final class SettingsViewController: UITableViewController {
    var onClose: ((Bool) -> Void)?
    var onAction: ((String) -> Void)?
    private let sections = SettingsData.load()
    private var changed = false

    init() {
        super.init(style: .insetGrouped)
    }

    required init?(coder: NSCoder) {
        fatalError("not used")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "CloudPlay settings"
        navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(done))
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        tableView.reloadData()
    }

    @objc private func done() {
        let callback = onClose
        let didChange = changed
        dismiss(animated: true) { callback?(didChange) }
    }

    private func choices(_ item: SettingItem) -> [(String, String)] {
        if item.dynamic == "regions" {
            return [("auto", "Auto (closest)")] + Prefs.knownRegions.map { ($0, SettingsData.regionName($0)) }
        }
        return Array(zip(item.values, item.titles))
    }

    private func item(_ indexPath: IndexPath) -> SettingItem {
        return sections[indexPath.section].items[indexPath.row]
    }

    override func numberOfSections(in tableView: UITableView) -> Int {
        return sections.count
    }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        return sections[section].items.count
    }

    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        return sections[section].title
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let it = item(indexPath)
        let cell = UITableViewCell(style: .subtitle, reuseIdentifier: nil)
        var content = cell.defaultContentConfiguration()
        content.text = it.title
        content.textProperties.numberOfLines = 0
        content.secondaryTextProperties.color = .secondaryLabel
        content.secondaryTextProperties.numberOfLines = 0
        let tag = indexPath.section * 1000 + indexPath.row
        switch it.type {
        case "list":
            let current = Prefs.string(it.key)
            content.secondaryText = choices(it).first(where: { $0.0 == current })?.1 ?? current
            cell.accessoryType = .disclosureIndicator
        case "switch":
            let toggle = UISwitch()
            toggle.isOn = Prefs.bool(it.key)
            toggle.tag = tag
            toggle.addTarget(self, action: #selector(switchChanged(_:)), for: .valueChanged)
            cell.accessoryView = toggle
            cell.selectionStyle = .none
            content.secondaryText = it.summary
        case "number":
            let stepper = UIStepper()
            stepper.minimumValue = Double(it.minValue)
            stepper.maximumValue = Double(it.maxValue)
            stepper.stepValue = Double(Swift.max(1, it.step))
            stepper.value = Double(Prefs.int(it.key))
            stepper.tag = tag
            stepper.addTarget(self, action: #selector(stepperChanged(_:)), for: .valueChanged)
            cell.accessoryView = stepper
            cell.selectionStyle = .none
            content.secondaryText = String(Prefs.int(it.key))
        case "text":
            content.secondaryText = Prefs.string(it.key)
            cell.accessoryType = .disclosureIndicator
        case "action":
            content.textProperties.color = (it.key == "reset" || it.key == "clear_data") ? .systemRed : .systemBlue
            content.secondaryText = it.summary
        default:
            content.secondaryText = it.summary
            cell.selectionStyle = .none
        }
        cell.contentConfiguration = content
        return cell
    }

    @objc private func switchChanged(_ sender: UISwitch) {
        let it = item(IndexPath(row: sender.tag % 1000, section: sender.tag / 1000))
        Prefs.setBool(it.key, sender.isOn)
        changed = true
    }

    @objc private func stepperChanged(_ sender: UIStepper) {
        let ip = IndexPath(row: sender.tag % 1000, section: sender.tag / 1000)
        Prefs.setInt(item(ip).key, Int(sender.value))
        changed = true
        tableView.reloadRows(at: [ip], with: .none)
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let it = item(indexPath)
        switch it.type {
        case "list":
            let picker = ChoiceViewController(title: it.title, choices: choices(it), current: Prefs.string(it.key)) { [weak self] value in
                Prefs.setString(it.key, value)
                self?.changed = true
            }
            navigationController?.pushViewController(picker, animated: true)
        case "text":
            let alert = UIAlertController(title: it.title, message: nil, preferredStyle: .alert)
            alert.addTextField { field in
                field.text = Prefs.string(it.key)
                field.keyboardType = .URL
                field.autocapitalizationType = .none
                field.autocorrectionType = .no
            }
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel, handler: nil))
            alert.addAction(UIAlertAction(title: "Save", style: .default) { [weak self, weak alert] _ in
                Prefs.setString(it.key, alert?.textFields?.first?.text ?? "")
                self?.changed = true
                self?.tableView.reloadData()
            })
            present(alert, animated: true)
        case "action":
            runAction(it.key)
        default:
            break
        }
    }

    private func runAction(_ key: String) {
        switch key {
        case "debug_log":
            navigationController?.pushViewController(DebugViewController(), animated: true)
        case "touch_reset":
            Prefs.setString("touch_layout", "")
            changed = true
            confirmDone("Touch layout reset")
        case "reset":
            ask("Reset settings to defaults?", "Your Xbox sign-in stays.") { [weak self] in
                Prefs.reset()
                self?.changed = true
                self?.tableView.reloadData()
            }
        case "clear_data":
            ask("Sign out and clear data?", "Removes cookies, cache and saved logins.") { [weak self] in
                self?.onAction?("clear_data")
            }
        default:
            break
        }
    }

    private func ask(_ title: String, _ message: String, _ yes: @escaping () -> Void) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel, handler: nil))
        alert.addAction(UIAlertAction(title: "OK", style: .destructive) { _ in yes() })
        present(alert, animated: true)
    }

    private func confirmDone(_ title: String) {
        let alert = UIAlertController(title: title, message: nil, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default, handler: nil))
        present(alert, animated: true)
    }
}

final class ChoiceViewController: UITableViewController {
    private let choices: [(String, String)]
    private var current: String
    private let onPick: (String) -> Void

    init(title: String, choices: [(String, String)], current: String, onPick: @escaping (String) -> Void) {
        self.choices = choices
        self.current = current
        self.onPick = onPick
        super.init(style: .insetGrouped)
        self.title = title
    }

    required init?(coder: NSCoder) {
        fatalError("not used")
    }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        return choices.count
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = UITableViewCell(style: .default, reuseIdentifier: nil)
        var content = cell.defaultContentConfiguration()
        content.text = choices[indexPath.row].1
        content.textProperties.numberOfLines = 0
        cell.contentConfiguration = content
        cell.accessoryType = choices[indexPath.row].0 == current ? .checkmark : .none
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        current = choices[indexPath.row].0
        onPick(current)
        navigationController?.popViewController(animated: true)
    }
}

final class DebugViewController: UIViewController {
    private let textView = UITextView()

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Debug log"
        view.backgroundColor = .systemBackground
        textView.isEditable = false
        textView.font = UIFont.monospacedSystemFont(ofSize: 11, weight: .regular)
        textView.frame = view.bounds
        textView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(textView)
        navigationItem.rightBarButtonItems = [
            UIBarButtonItem(barButtonSystemItem: .action, target: self, action: #selector(share(_:))),
            UIBarButtonItem(title: "Copy", style: .plain, target: self, action: #selector(copyReport))
        ]
        if navigationController?.viewControllers.first === self {
            navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(close))
        }
        textView.text = DebugLog.report()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        let end = NSRange(location: Swift.max(0, (textView.text as NSString).length - 1), length: 1)
        textView.scrollRangeToVisible(end)
    }

    @objc private func copyReport() {
        UIPasteboard.general.string = DebugLog.report()
        title = "Copied"
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in self?.title = "Debug log" }
    }

    @objc private func share(_ sender: UIBarButtonItem) {
        let sheet = UIActivityViewController(activityItems: [DebugLog.report()], applicationActivities: nil)
        sheet.popoverPresentationController?.barButtonItem = sender
        present(sheet, animated: true)
    }

    @objc private func close() {
        dismiss(animated: true)
    }
}
